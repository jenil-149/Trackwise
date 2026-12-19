import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Trackwise | Adaptive Coding Practice",
  description:
    "Track problem history, inspect code patterns, and focus your practice on verified concept gaps.",
};

const themeInitScript = `try{var v=localStorage.getItem("color-scheme");if(v==="light"||v==="dark"){document.querySelector('meta[name="color-scheme"]').content=v;}}catch(e){}`;
const reactDevToolsFilterScript = `try{var origErr=console.error;console.error=function(){var first=arguments[0];var msg=typeof first==="string"?first:first&&typeof first.message==="string"?first.message:"";if(msg.indexOf("The children should not have changed if we pass in the same set.")!==-1)return;return origErr.apply(console,arguments);};}catch(e){}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <meta name="color-scheme" content="light dark" />
      </head>
      <body className={`${geistSans.className} min-h-[100dvh] antialiased`}>
        <Script id="theme-init" strategy="beforeInteractive">
          {themeInitScript}
        </Script>
        {process.env.NODE_ENV === "development" ? (
          <Script id="devtools-noise-filter" strategy="beforeInteractive">
            {reactDevToolsFilterScript}
          </Script>
        ) : null}
        {children}
      </body>
    </html>
  );
}
