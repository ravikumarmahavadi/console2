# React + Tailwind + React Flow source

This folder contains the framework version of the Live Tool Flow Visualizer requested for future standalone frontend packaging. It is deliberately isolated and is **not required** by the current K8SCONSOLE runtime, so the existing Node/HTML setup is not changed.

```bash
cd frontend/live-tool-flow
npm install
npm run dev
```

The integrated production view is served by `/live-tool-flow.html` and is dependency-free so it works with the current `npm start` command.
