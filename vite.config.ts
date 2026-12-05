import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/supabase/vite";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "0.0.0.0",
    port: 5000,
    allowedHosts: true as const,
    watch: {
      ignored: ["**/.local/**"],
    },
  },
  plugins: [
    react(),
    mcpPlugin(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
