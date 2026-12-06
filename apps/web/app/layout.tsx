import "./globals.css";
export const metadata = { title: "PeopleCore | Workforce OS", description: "Employee lifecycle and workforce management" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
