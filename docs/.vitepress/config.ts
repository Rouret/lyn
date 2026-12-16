import { defineConfig, type DefaultTheme } from "vitepress";
import { version } from "../../package.json";
import { writeLlmsFiles } from "./llms";

const SITE_URL = "https://rouret.github.io/lyn/";
const DESCRIPTION = "The Bun backend that comes already wired: Postgres, auth, validation and OpenAPI built in and preconfigured";

const sidebar = [
  {
    text: "Introduction",
    items: [
      { text: "What is Lyn?", link: "/guide/introduction" },
      { text: "Getting started", link: "/guide/getting-started" },
      { text: "Project structure", link: "/guide/project-structure" },
    ],
  },
  {
    text: "Essentials",
    items: [
      { text: "Routing", link: "/essentials/routing" },
      { text: "Handlers", link: "/essentials/handlers" },
      { text: "Middleware", link: "/essentials/middleware" },
      { text: "Validation", link: "/essentials/validation" },
      { text: "Errors", link: "/essentials/errors" },
      { text: "Server", link: "/essentials/server" },
    ],
  },
  {
    text: "Configuration",
    items: [
      { text: "Overview", link: "/configuration/overview" },
      { text: "Environment variables", link: "/configuration/environment-variables" },
      { text: "CORS", link: "/configuration/cors" },
      { text: "Rate limiting", link: "/configuration/rate-limiting" },
      { text: "Logging", link: "/configuration/logging" },
    ],
  },
  {
    text: "Integrations",
    items: [
      { text: "Database", link: "/integrations/database" },
      { text: "Migrations", link: "/integrations/migrations" },
      { text: "Authentication", link: "/integrations/auth" },
      { text: "OpenAPI", link: "/integrations/openapi" },
    ],
  },
  {
    text: "Guides",
    items: [
      { text: "User accounts in five minutes", link: "/guides/user-accounts" },
      { text: "Best practices", link: "/guides/best-practices" },
      { text: "Security checklist", link: "/guides/security-checklist" },
      { text: "Testing", link: "/guides/testing" },
      { text: "Performance", link: "/guides/performance" },
      { text: "Production", link: "/guides/production" },
    ],
  },
  {
    text: "Reference",
    items: [{ text: "API", link: "/reference/api" }],
  },
] satisfies DefaultTheme.SidebarItem[];

export default defineConfig({
  title: "Lyn",
  description: DESCRIPTION,
  base: "/lyn/",
  cleanUrls: true,
  srcExclude: ["features/**"],
  lastUpdated: true,
  head: [["link", { rel: "alternate", type: "text/plain", title: "llms.txt", href: "/lyn/llms.txt" }]],
  buildEnd: ({ srcDir, outDir }) =>
    writeLlmsFiles({
      title: "Lyn",
      summary: `${DESCRIPTION}. Pass a Drizzle schema and get a typed db in every handler; pass defineAuth() and get sign-up, sign-in and sessions; no ORM, auth library or middleware to set up.`,
      siteUrl: SITE_URL,
      sourceUrl: "https://raw.githubusercontent.com/Rouret/lyn/main/docs",
      srcDir,
      outDir,
      sidebar,
    }),
  themeConfig: {
    nav: [
      { text: "Guide", link: "/guide/introduction", activeMatch: "^/(guide|essentials|integrations|guides)/" },
      { text: "Configuration", link: "/configuration/overview", activeMatch: "^/configuration/" },
      { text: "Reference", link: "/reference/api", activeMatch: "^/reference/" },
      {
        text: `v${version}`,
        items: [
          { text: "Changelog", link: "https://github.com/Rouret/lyn/releases" },
          { text: "Roadmap", link: "https://github.com/Rouret/lyn#roadmap" },
          { text: "Contributing", link: "https://github.com/Rouret/lyn/blob/main/CONTRIBUTING.md" },
        ],
      },
    ],
    sidebar,
    outline: { level: [2, 3], label: "On this page" },
    socialLinks: [{ icon: "github", link: "https://github.com/Rouret/lyn" }],
    editLink: {
      pattern: "https://github.com/Rouret/lyn/edit/main/docs/:path",
      text: "Edit this page on GitHub",
    },
    search: { provider: "local" },
    footer: { message: "Released under the MIT License." },
  },
});
