/**
 * robots.txt parsing and crawling-policy evaluation (RFC 9309, simplified).
 * Supports user-agent groups, allow/disallow prefix rules with `*`
 * wildcards and `$` end anchors, crawl-delay (parsed, informational) and
 * Sitemap declarations. Longest matching rule wins; Allow wins ties.
 */

export type RobotsRuleType = "allow" | "disallow";

export interface RobotsRule {
  type: RobotsRuleType;
  /** Raw rule path pattern (may contain `*` and trailing `$`). */
  path: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelayMs?: number;
}

export interface RobotsTxt {
  groups: RobotsGroup[];
  sitemaps: string[];
  /** False when malformed lines were found (recorded in `errors`). */
  valid: boolean;
  errors: string[];
}

/** Parses robots.txt content into groups + sitemaps, collecting syntax errors. */
export function parseRobotsTxt(content: string): RobotsTxt {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const errors: string[] = [];
  let current: RobotsGroup | null = null;
  let currentHasRules = false;
  let groupOpen = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (line.length === 0) {
      // Blank line terminates the current group (RFC 9309 records are blank-line separated).
      groupOpen = false;
      currentHasRules = false;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon === -1) {
      errors.push(`Malformed robots.txt line: "${line}"`);
      continue;
    }
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (current === null || currentHasRules || !groupOpen) {
        current = { agents: [], rules: [] };
        groups.push(current);
        currentHasRules = false;
      }
      groupOpen = true;
      current.agents.push(value.toLowerCase());
    } else if (field === "allow" || field === "disallow") {
      if (current === null) {
        current = { agents: ["*"], rules: [] };
        groups.push(current);
      }
      if (value.length > 0) {
        current.rules.push({ type: field, path: value });
      }
      currentHasRules = true;
    } else if (field === "crawl-delay") {
      if (current !== null) {
        const seconds = Number.parseFloat(value);
        if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelayMs = Math.round(seconds * 1000);
      }
      currentHasRules = true;
    } else if (field === "sitemap") {
      if (value.length > 0) sitemaps.push(value);
    }
    // Unknown fields are ignored per RFC 9309.
  }
  return { groups, sitemaps, valid: errors.length === 0, errors };
}

function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}${anchored ? "$" : ""}`);
}

/**
 * Whether `path` (pathname + query) may be crawled by `userAgent`.
 * Prevention: most-specific group (exact agent beats `*`) wins; within the
 * group the longest matching rule wins and Allow wins ties.
 */
export function isPathAllowed(path: string, robots: RobotsTxt, userAgent = "SeoIntelligenceBot"): boolean {
  const ua = userAgent.toLowerCase();
  const exact = robots.groups.find((g) => g.agents.some((a) => a === ua));
  const wildcard = robots.groups.find((g) => g.agents.some((a) => a === "*"));
  const group = exact ?? wildcard;
  if (!group) return true;

  let bestLength = -1;
  let verdict: boolean | null = null;
  for (const rule of group.rules) {
    if (!patternToRegExp(rule.path).test(path)) continue;
    const length = rule.path.length;
    if (length > bestLength) {
      bestLength = length;
      verdict = rule.type === "allow";
    } else if (length === bestLength && rule.type === "allow") {
      verdict = true;
    }
  }
  return verdict ?? true;
}

/** Effective crawl-delay (ms) for the agent, if declared. */
export function getCrawlDelayMs(robots: RobotsTxt, userAgent = "SeoIntelligenceBot"): number | undefined {
  const ua = userAgent.toLowerCase();
  const exact = robots.groups.find((g) => g.agents.some((a) => a === ua));
  const wildcard = robots.groups.find((g) => g.agents.some((a) => a === "*"));
  return (exact ?? wildcard)?.crawlDelayMs;
}
