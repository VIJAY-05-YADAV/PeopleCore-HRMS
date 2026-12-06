import type { Config } from "tailwindcss";
const config: Config = { content: ["./app/**/*.{js,ts,jsx,tsx}"], theme: { extend: { colors: { ink: "#172033", muted: "#758198", brand: "#635BFF", canvas: "#F5F7FB" }, boxShadow: { soft: "0 12px 40px rgba(27,39,70,.07)" } } }, plugins: [] };
export default config;
