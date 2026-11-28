import { createRoot } from "react-dom/client";
import App, { type AppSurface } from "./App.tsx";

const requestedSurface = new URLSearchParams(window.location.search).get("surface");
const surface: AppSurface = isAppSurface(requestedSurface) ? requestedSurface : "web";
document.body.dataset.surface = surface;

createRoot(document.getElementById("root")!).render(<App surface={surface} />);

function isAppSurface(value: string | null): value is AppSurface {
  return value === "web" || value === "chat" || value === "tasks" || value === "floating";
}
