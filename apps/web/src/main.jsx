import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import { watchFocus } from "./Key.jsx";
import { startPrefs } from "./prefs.js";
import { followAddress } from "./route.js";
import "./style.css";

await startPrefs();
followAddress();
watchFocus();
createRoot(document.getElementById("root")).render(<App />);
