import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, useEdgesState, useNodesState } from "@xyflow/react";

const statusStyle = {
  success: "border-emerald-500/50 shadow-emerald-500/10",
  processing: "border-amber-400/80 shadow-amber-500/20",
  alert: "border-rose-500/90 shadow-rose-500/20",
  idle: "border-slate-600 shadow-black/30"
};
const dotStyle = { success:"bg-emerald-400", processing:"bg-amber-400 animate-pulse", alert:"bg-rose-500 animate-pulse", idle:"bg-slate-500" };

function ToolNode({ data, selected }) {
  return <button className={`w-48 rounded-xl border bg-slate-950/95 p-3 text-left shadow-xl transition hover:-translate-y-0.5 ${statusStyle[data.status]} ${selected?"ring-2 ring-cyan-400/40":""}`}>
    <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-0 !bg-cyan-400" />
    <div className="flex items-start gap-2"><div className="grid h-8 w-8 place-items-center rounded-lg border border-cyan-700 bg-cyan-950 text-[10px] font-black text-cyan-100">{data.icon}</div><div className="min-w-0 flex-1"><div className="truncate text-xs font-black text-white">{data.label}</div><div className="mt-1 line-clamp-2 text-[9px] text-slate-400">{data.role}</div></div><span className={`mt-1 h-2.5 w-2.5 rounded-full ${dotStyle[data.status]}`} /></div>
    <div className="mt-3 inline-flex rounded-full border border-slate-700 bg-slate-900 px-2 py-1 text-[8px] font-bold uppercase tracking-wide text-slate-300">{data.statusLabel}</div>
    <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-0 !bg-cyan-400" />
  </button>;
}

const nodeTypes = { tool: ToolNode };
const seedNodes = [
  ["dynatrace","Dynatrace","DT","Problem, trace and service evidence",0,0], ["splunk","Splunk","SP","Logs and event timeline",0,180],
  ["github-enterprise","GitHub Enterprise","GE","Commits, PRs and config changes",300,0], ["jenkins","Jenkins","J","Build evidence",300,180],
  ["identify","Identify Agent","ID","Normalise alert and scope",600,0], ["rca","RCA Agent","RA","Evidence-backed root cause",600,180],
  ["policy","Risk & Policy","RP","Risk, approval and action controls",900,90], ["kubernetes","Kubernetes","K8","Governed execution and validation",1200,0],
  ["servicenow","ServiceNow","SN","Incident, change and approvals",1200,180], ["confluence","Confluence","CF","Runbooks and RCA knowledge",1500,90]
].map(([id,label,icon,role,x,y])=>({id,type:"tool",position:{x,y},data:{label,icon,role,status:"idle",statusLabel:"Loading"}}));
const seedEdges = [["dynatrace","identify"],["splunk","identify"],["github-enterprise","rca"],["jenkins","rca"],["identify","rca"],["rca","policy"],["policy","kubernetes"],["kubernetes","servicenow"],["rca","confluence"]].map(([source,target],i)=>({id:`e${i}`,source,target,animated:true,markerEnd:{type:MarkerType.ArrowClosed},style:{stroke:"#4d819d",strokeWidth:2}}));

export function LiveToolFlow() {
  const [nodes,setNodes,onNodesChange] = useNodesState(seedNodes);
  const [edges,setEdges,onEdgesChange] = useEdgesState(seedEdges);
  const [selected,setSelected] = useState(null);
  const [loading,setLoading] = useState(false);

  const refresh = useCallback(async()=>{
    setLoading(true);
    try {
      const [integrationResponse,namespaceResponse] = await Promise.all([fetch("/api/ui/integrations"),fetch("/api/namespaces")]);
      const integrationPayload = await integrationResponse.json();
      const namespacePayload = await namespaceResponse.json();
      const byId = Object.fromEntries((integrationPayload.integrations||[]).map(item=>[item.id,item]));
      setNodes(current=>current.map(node=>{
        const connector=byId[node.id];
        let status=connector?(connector.configured?"success":"idle"):"success";
        if(node.id==="kubernetes") status=(namespacePayload.namespaces||[]).length?"success":"alert";
        return {...node,data:{...node.data,status,statusLabel:status==="success"?"Idle / Success":status==="alert"?"Alert":"Not configured"}};
      }));
    } catch {
      setNodes(current=>current.map(node=>({...node,data:{...node.data,status:"alert",statusLabel:"API error"}})));
    } finally { setLoading(false); }
  },[setNodes]);
  useEffect(()=>{refresh(); const id=setInterval(refresh,30000); return()=>clearInterval(id)},[refresh]);
  const selectedNode=useMemo(()=>nodes.find(node=>node.id===selected),[nodes,selected]);

  return <div className="grid h-full grid-rows-[auto_1fr] bg-[#020a14] text-white">
    <header className="flex items-center justify-between border-b border-cyan-950 bg-slate-950/95 p-4"><div><div className="text-[10px] font-black tracking-[.2em] text-cyan-400">LIVE DEVOPS INTELLIGENCE</div><h1 className="text-xl font-black">Live Tool Flow Visualizer</h1></div><button onClick={refresh} className="rounded-lg border border-cyan-700 bg-cyan-900/30 px-4 py-2 text-xs font-bold text-cyan-100">{loading?"Refreshing...":"Refresh Live"}</button></header>
    <main className="grid min-h-0 grid-cols-[1fr_300px] gap-2 p-2"><section className="overflow-hidden rounded-xl border border-cyan-950 bg-slate-950"><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onNodeClick={(_,node)=>setSelected(node.id)} fitView><Background color="#16344a" gap={28}/><MiniMap pannable zoomable/><Controls/></ReactFlow></section><aside className="overflow-auto rounded-xl border border-cyan-950 bg-slate-950 p-4">{selectedNode?<><div className="text-lg font-black">{selectedNode.data.label}</div><div className="mt-2 text-xs text-slate-400">{selectedNode.data.role}</div><div className="mt-4 rounded-lg border border-slate-800 bg-slate-900 p-3 text-xs">Status: {selectedNode.data.statusLabel}</div></>:<div className="text-xs text-slate-400">Click a node to inspect it.</div>}</aside></main>
  </div>;
}
