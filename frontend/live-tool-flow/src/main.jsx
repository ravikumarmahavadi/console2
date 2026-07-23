import React from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./index.css";
import { LiveToolFlow } from "./LiveToolFlow";
createRoot(document.getElementById("root")).render(<LiveToolFlow />);
