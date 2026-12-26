import "./lib/rename";
import "./lib/steadyRpc";
import { Buffer } from "buffer";
// The Stellar SDK uses Node's Buffer; provide it in the browser before anything else loads.
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;

import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, Outlet, useLocation } from "react-router-dom";
import { Home } from "./pages/Home";
import { Merchant } from "./pages/Merchant";
import { ResetWallets } from "./pages/ResetWallets";

import { Business, ChooseWorkspace } from "./pages/Business";
import { SimpleHeader } from "./components/Workspace";
import { pageTitle } from "./lib/title";
import { Pay } from "./pages/Pay";
import { Lend } from "./pages/Lend";
import { Receipt } from "./pages/Receipt";
import { Terminal } from "./pages/Terminal";
import { Storefront, StoreCheckout } from "./pages/Storefront";
import "./styles.css";
import "./workspace.css";
import "./commerce.css";

function PageTitle() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    document.title = pageTitle(pathname, search);
  }, [pathname, search]);
  return null;
}

function AppLayout() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname, search]);
  const standalone = /^\/(pay|receipt|terminal|buy)\//.test(pathname);
  return (
    <main className="app">
      {standalone && <SimpleHeader />}
      <Outlet key={standalone ? pathname + search : undefined} />
    </main>
  );
}

function App() {
  return (
    <BrowserRouter>
      <PageTitle />
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/reset" element={<ResetWallets />} />
          <Route element={<Business />}>
            <Route path="/app" element={<ChooseWorkspace />} />
            <Route path="/merchant/*" element={<Merchant />} />
            <Route path="/lend" element={<Lend />} />
          </Route>
          <Route path="/s/:slug" element={<Storefront />} />
          <Route path="/buy/:till/:key" element={<StoreCheckout />} />
          <Route path="/pay/:till/:order" element={<Pay />} />
          <Route path="/receipt/:till/:order" element={<Receipt />} />
          <Route path="/terminal/:till" element={<Terminal />} />
        </Route>
        <Route
          path="*"
          element={
            <main>
              <Home />
            </main>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
