import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AuthenticateWithRedirectCallback, ClerkProvider } from "@clerk/react";
import App from "./App";
import "./index.css";

const clerkPublishableKey = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || "").trim();
const isSsoCallback = window.location.pathname === "/sso-callback";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {clerkPublishableKey ? (
      <ClerkProvider publishableKey={clerkPublishableKey} afterSignOutUrl="/">
        {isSsoCallback ? (
          <div className="min-h-screen flex items-center justify-center bg-canvas text-stone-600 text-sm">
            Completing Google sign-in...
            <AuthenticateWithRedirectCallback
              signInFallbackRedirectUrl="/"
              signUpFallbackRedirectUrl="/"
            />
          </div>
        ) : (
          <App />
        )}
      </ClerkProvider>
    ) : (
      <App />
    )}
  </StrictMode>
);
