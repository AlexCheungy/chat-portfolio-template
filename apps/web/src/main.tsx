import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { track } from "./analytics";
import { ChatApp } from "./chat/ChatApp";
import { ContactForm } from "./contact/ContactForm";
import "./index.css";

track("pageview"); // once per load; module code doesn't rerun under StrictMode

// The page itself is static HTML (index.html); React owns only the assistant window and the footer form.
const host = document.getElementById("chat-app");
if (host) {
  createRoot(host).render(
    <StrictMode>
      <ChatApp />
    </StrictMode>,
  );
}
const contactHost = document.getElementById("contact-form");
if (contactHost) {
  createRoot(contactHost).render(
    <StrictMode>
      <ContactForm />
    </StrictMode>,
  );
}
