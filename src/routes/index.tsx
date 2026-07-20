import { createFileRoute } from "@tanstack/react-router";
import { ClientOnly } from "@tanstack/react-router";
import App from "@/App";
import "@/kasirpro.css";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "KasirPro - Aplikasi Kasir Profesional" },
      { name: "description", content: "Aplikasi kasir POS profesional untuk toko dan usaha kecil menengah." },
      { property: "og:title", content: "KasirPro - Aplikasi Kasir Profesional" },
      { property: "og:description", content: "Aplikasi kasir POS profesional untuk toko dan usaha kecil menengah." },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <ClientOnly fallback={<div style={{ minHeight: "100vh", background: "#001D39" }} />}>
      <App />
    </ClientOnly>
  );
}
