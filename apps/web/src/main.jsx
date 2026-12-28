import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import { watchFocus } from "./Key.jsx";
import { followAddress } from "./route.js";
import "./style.css";

followAddress();
watchFocus();
createRoot(document.getElementById("root")).render(<App />);
