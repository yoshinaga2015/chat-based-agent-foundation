import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./domain";
import "./app.css";
import "./ai-glow-trial.css";

const root = document.querySelector("#root");
if (root) createRoot(root).render(<StrictMode><App /></StrictMode>);
