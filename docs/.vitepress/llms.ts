// Writes llms.txt and llms-full.txt (https://llmstxt.org) next to the built
// site, from the sidebar, so a new page is listed without anyone thinking of it.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type SidebarItem = { text: string; link: string };
type SidebarGroup = { text: string; items: SidebarItem[] };

type LlmsSite = {
  title: string;
  summary: string;
  siteUrl: string;
  sourceUrl: string;
  srcDir: string;
  outDir: string;
  sidebar: SidebarGroup[];
};

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

const readPage = (srcDir: string, link: string): string =>
  readFileSync(join(srcDir, `${link}.md`), "utf8");

const withoutFrontmatter = (page: string): string => page.replace(FRONTMATTER, "");

const frontmatterDescription = (page: string): string | undefined =>
  page.match(FRONTMATTER)?.[1]?.match(/^description:\s*"(.+)"$/m)?.[1];

const describe = (link: string, page: string): string => {
  const description = frontmatterDescription(page);
  if (!description) throw new Error(`docs${link}.md needs a description in its frontmatter, for llms.txt`);
  return description;
};

const renderIndex = (site: LlmsSite): string => {
  const sections = site.sidebar.map((group) => {
    const items = group.items.map((item) => {
      const description = describe(item.link, readPage(site.srcDir, item.link));
      return `- [${item.text}](${site.sourceUrl}${item.link}.md): ${description}`;
    });
    return `## ${group.text}\n\n${items.join("\n")}`;
  });
  return [
    `# ${site.title}`,
    `> ${site.summary}`,
    [
      "Lyn runs on Bun only (>= 1.3.6). Install it with `bun add @rouret/lyn`.",
      "Import Drizzle and better-auth through `@rouret/lyn/db` and `@rouret/lyn/auth`, never on their own.",
      "Start the app with `NODE_ENV` set: Lyn refuses to start without it.",
      `The links below are the Markdown sources of ${site.siteUrl}. Every page in one file: ${site.siteUrl}llms-full.txt`,
    ].join("\n"),
    ...sections,
  ].join("\n\n") + "\n";
};

const renderFull = (site: LlmsSite): string => {
  const pages = site.sidebar.flatMap((group) => group.items).map((item) => {
    const body = withoutFrontmatter(readPage(site.srcDir, item.link)).trim();
    return `<!-- ${site.siteUrl.replace(/\/$/, "")}${item.link} -->\n\n${body}`;
  });
  return [`# ${site.title}\n\n> ${site.summary}`, ...pages].join("\n\n---\n\n") + "\n";
};

const uniqueLinks = (sidebar: SidebarGroup[]): SidebarGroup[] => {
  const seen = new Set<string>();
  return sidebar.map((group) => ({
    ...group,
    items: group.items.filter((item) => !seen.has(item.link) && seen.add(item.link)),
  }));
};

export const writeLlmsFiles = (site: LlmsSite): void => {
  const unique = { ...site, sidebar: uniqueLinks(site.sidebar) };
  writeFileSync(join(site.outDir, "llms.txt"), renderIndex(unique));
  writeFileSync(join(site.outDir, "llms-full.txt"), renderFull(unique));
};
