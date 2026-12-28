import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import { followAddress } from "./route.js";
import "./style.css";

followAddress();
createRoot(document.getElementById("root")).render(<App />);
