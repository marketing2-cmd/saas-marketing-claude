import "./globals.css";

export const metadata = {
  title: "Cobrança WhatsApp",
  description: "Gestão financeira e régua de cobrança automática pelo WhatsApp",
};

export default function RootLayout({ children }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
