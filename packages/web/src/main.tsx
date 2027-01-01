import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { installHoverTitles } from "./hoverTitle";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import "./domain";
import "./app.css";
import "ai-glow/ai-glow.css";
import "./matte.css";

installHoverTitles(document);
const root = document.querySelector("#root");
if (root) createRoot(root).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);
