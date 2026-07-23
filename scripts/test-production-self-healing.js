"use strict";
const assert=require("assert");
const {createContext,evolve,digest}=require("../shared-intelligence/core/immutableContext");
const policy=require("../shared-intelligence/services/policyEngine");
const rollback=require("../shared-intelligence/agents/rollbackPlanGeneratorAgent");
const circuit=require("../shared-intelligence/services/circuitBreakerService");
const ledger=require("../shared-intelligence/services/auditTrailLedger");

(async()=>{
 const ctx=createContext({incident:{incidentId:"TEST-1"}}); assert(Object.isFrozen(ctx)); const next=evolve(ctx,{value:1},"test"); assert.equal(next.revision,1); assert.notEqual(digest(ctx),digest(next));
 const blocked=await policy.evaluate({action:{action:"DELETE_NAMESPACE"}}); assert.equal(blocked.allow,false); assert.equal(blocked.hardBlock,true);
 const plan=rollback.plan({action:"SCALE_DEPLOYMENT",namespace:"dev",service:"api"},{replicas:2}); assert.equal(plan.executable,true); assert(plan.argv.includes("--replicas=2"));
 const input={namespace:"dev",service:`test-${Date.now()}`,incidentId:"CB"}; circuit.recordFailure(input,"one"); const state=circuit.recordFailure(input,"two"); assert.equal(state.open,true);
 const record=ledger.append({type:"TEST",decision:{allow:true}}); assert(record.hash); assert.equal(ledger.verify().valid,true);
 console.log("Production self-healing controls passed: immutable context, hard block, rollback plan, circuit breaker and ledger integrity.");
})().catch(error=>{console.error(error);process.exit(1);});
