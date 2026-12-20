import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AdminApp } from "./AdminApp";
import "../styles/tokens.css";
import "./admin.css";

const host = document.getElementById("admin-app");
if (host) {
  createRoot(host).render(
    <StrictMode>
      <AdminApp />
    </StrictMode>,
  );
}
