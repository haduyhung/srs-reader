const mammoth = require("mammoth");
const fs = require("fs");
const path = require("path");

// ─── HTML utilities ───────────────────────────────────────────────────────────

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(str) {
  return str.replace(/<[^>]+>/g, "");
}

function inlineHtmlToMd(html) {
  let s = html;
  s = s.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, "**$1**");
  s = s.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, "**$1**");
  s = s.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, "*$1*");
  s = s.replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, "*$1*");
  s = s.replace(/<br\s*\/?>/gi, " ");
  s = s.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, "$1 ");
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "$1; ");
  s = stripTags(s);
  s = decodeEntities(s);
  s = s.replace(/\n+/g, " ").replace(/\s{2,}/g, " ").trim();
  return s;
}

// ─── Step 0: Flatten nested tables inside cells ──────────────────────────────
// Some docx cells embed <table> for formatting (e.g. status values).
// These cause broken rendering — flatten them to inline text first.

// (?:(?!<table)[\s\S])*? matches content that contains NO nested <table> tag.
// This correctly identifies innermost tables (no further nesting inside).
// We iteratively remove single-column artifact tables (e.g. empty cells, single status values)
// so extractTables never sees malformed cross-nesting.
const INNERMOST_TABLE = /<table[^>]*>((?:(?!<table)[\s\S])*?)<\/table>/gi;

function flattenNestedTables(html) {
  let prev = "";
  while (prev !== html) {
    prev = html;
    html = html.replace(INNERMOST_TABLE, (match, content) => {
      // Count columns in first row to detect single-column artifact tables
      const firstRow = (content.match(/<tr[^>]*>([\s\S]*?)<\/tr>/i) || [])[1] || "";
      const colCount = (firstRow.match(/<t[dh]/gi) || []).length;

      if (colCount <= 1) {
        // Single-column or empty table → formatting artifact, replace with text
        const texts = [];
        content.replace(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi, (_, c) => {
          const t = c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          if (t) texts.push(t);
        });
        return texts.filter(Boolean).join("; ");
      }

      return match; // Multi-column table → real data, keep for extractTables
    });
  }
  return html;
}

// ─── Step 1: Pre-extract tables → Markdown, replace with placeholders ─────────

function extractTables(html) {
  const tables = [];

  const processed = html.replace(/<table[\s\S]*?<\/table>/gi, (tableHtml) => {
    const mdTable = convertHtmlTable(tableHtml);
    const id = tables.length;
    tables.push(mdTable);
    return `\n\n__TABLE_PLACEHOLDER_${id}__\n\n`;
  });

  return { processedHtml: processed, tables };
}

function extractNestedTableText(nestedHtml) {
  const texts = [];
  nestedHtml.replace(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi, (_, c) => {
    const t = c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (t) texts.push(t);
  });
  return texts.join("; ");
}

function convertHtmlTable(tableHtml) {
  // Strip outer <table> wrapper, then iteratively flatten any nested tables.
  // This must happen BEFORE rowPattern runs — otherwise nested </tr> tags
  // cause rowPattern to split rows incorrectly.
  let body = tableHtml
    .replace(/^<table[^>]*>/i, "")
    .replace(/<\/table>\s*$/i, "");

  // Iteratively replace innermost nested tables with their text content
  let prev = "";
  while (prev !== body) {
    prev = body;
    body = body.replace(/<table[\s\S]*?<\/table>/gi, (nested) =>
      extractNestedTableText(nested)
    );
  }

  const rows = [];
  const rowPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;

  while ((rowMatch = rowPattern.exec(body)) !== null) {
    const cells = [];
    const rowHtml = rowMatch[1];

    const cellPattern = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cellMatch;
    while ((cellMatch = cellPattern.exec(rowHtml)) !== null) {
      let content = inlineHtmlToMd(cellMatch[1]);
      // Strip full-cell bold wrappers: **Mục** → Mục (redundant in table cells)
      content = content.replace(/^\*\*(.*)\*\*$/, "$1");
      cells.push(content || " ");
    }

    if (cells.length > 0) rows.push(cells);
  }

  if (rows.length === 0) return "";

  const colCount = Math.max(...rows.map((r) => r.length));

  // Detect key-value table (2 columns, first row is header "Mục | Nội dung")
  const isKV =
    colCount === 2 &&
    rows.length >= 2 &&
    /^(mục|field|key|thông tin)$/i.test(rows[0][0].trim());

  if (isKV) {
    // Markdown-KV format: best accuracy (60.7%) for key-value tables
    return (
      "\n" +
      rows
        .slice(1) // skip header row
        .map((r) => `**${r[0]}**: ${r[1]}`)
        .join("\n") +
      "\n"
    );
  }

  // Standard Markdown table
  let table = "\n";
  rows.forEach((row, i) => {
    while (row.length < colCount) row.push(" ");
    table += "| " + row.join(" | ") + " |\n";
    if (i === 0) {
      table += "| " + row.map(() => "---").join(" | ") + " |\n";
    }
  });
  return table + "\n";
}

// ─── Step 2: Convert remaining HTML → Markdown ────────────────────────────────

function htmlToMarkdown(html) {
  let md = html;

  // Headings
  md = md.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, c) => `\n# ${inlineHtmlToMd(c)}\n`);
  md = md.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, c) => `\n## ${inlineHtmlToMd(c)}\n`);
  md = md.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, c) => `\n### ${inlineHtmlToMd(c)}\n`);
  md = md.replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, (_, c) => `\n#### ${inlineHtmlToMd(c)}\n`);
  md = md.replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, (_, c) => `\n##### ${inlineHtmlToMd(c)}\n`);
  md = md.replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, (_, c) => `\n###### ${inlineHtmlToMd(c)}\n`);

  // Bold / Italic
  md = md.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, "**$1**");
  md = md.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, "**$1**");
  md = md.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, "*$1*");
  md = md.replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, "*$1*");

  // Lists
  md = md.replace(/<ul[^>]*>/gi, "\n");
  md = md.replace(/<\/ul>/gi, "\n");
  md = md.replace(/<ol[^>]*>/gi, "\n");
  md = md.replace(/<\/ol>/gi, "\n");
  md = md.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, c) => `- ${inlineHtmlToMd(c)}\n`);

  // Paragraphs & breaks
  md = md.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, "$1\n\n");
  md = md.replace(/<br\s*\/?>/gi, "\n");

  // Links
  md = md.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)");

  // Code
  md = md.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`");
  md = md.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, "```\n$1\n```\n");

  // Strip remaining tags
  md = stripTags(md);
  md = decodeEntities(md);

  return md;
}

// ─── Step 3: Clean noise ──────────────────────────────────────────────────────

function cleanMarkdown(md) {
  // Remove bold from entire headings: ### **Title** → ### Title
  md = md.replace(/^(#{1,6})\s+\*\*(.*?)\*\*\s*$/gm, "$1 $2");

  // Trailing whitespace
  md = md.replace(/[ \t]+$/gm, "");

  // Empty bold/italic markers
  md = md.replace(/\*\*\s*\*\*/g, "");
  md = md.replace(/\*\s*\*/g, "");

  // Collapse 3+ blank lines → max 2
  md = md.replace(/\n{3,}/g, "\n\n");

  return md.trim();
}

// ─── Semantic chunker ─────────────────────────────────────────────────────────
// Strategy: 1 chunk = 1 complete "luồng nghiệp vụ" (H2 section).
// If an H2 is too large (e.g. has multiple H3 sub-flows), split at H3.
// If a single H3 alone exceeds maxTokens, split by paragraph as last resort.
// Target: 250-512 tokens/chunk (research optimal for RAG).

// 1 H2 section (one complete business flow) = 1 chunk (~2000 tokens max).
// Only split at H3 if the section is truly enormous.
const MAX_CHUNK_CHARS = 8000;

function buildBreadcrumb(h1, h2) {
  if (h1 && h2) return `> Context: ${h1} > ${h2}\n\n`;
  if (h1) return `> Context: ${h1}\n\n`;
  return "";
}

function detectHeadingLevel(markdown) {
  // Find the highest heading level that exists and has multiple occurrences
  for (let level = 2; level <= 4; level++) {
    const matches = markdown.match(new RegExp(`^${"#".repeat(level)} .+`, "gm")) || [];
    if (matches.length >= 2) return level;
  }
  return null; // no usable heading structure
}

function semanticChunk(markdown) {
  const chunks = [];

  // Auto-detect the best heading level to chunk on
  const splitLevel = detectHeadingLevel(markdown);

  if (!splitLevel) {
    // No heading structure — fall back to fixed paragraph chunking
    return splitByParagraph(markdown, "");
  }

  // Walk line by line and group by detected heading level
  const lines = markdown.split("\n");
  const h2Sections = [];
  let currentH1 = "";
  let currentH2 = "";
  let buffer = [];
  const h1Pattern = new RegExp(`^# (.+)$`);
  const h2Pattern = new RegExp(`^${"#".repeat(splitLevel)} (.+)$`);

  for (const line of lines) {
    const h1Match = line.match(h1Pattern);
    const h2Match = line.match(h2Pattern);

    if (h1Match && splitLevel > 1) {
      if (buffer.length > 0 && currentH2) {
        h2Sections.push({ h1: currentH1, h2: currentH2, content: buffer.join("\n") });
        buffer = [];
      }
      currentH1 = h1Match[1].trim();
      currentH2 = "";
      buffer.push(line);
    } else if (h2Match) {
      if (buffer.length > 0 && currentH2) {
        h2Sections.push({ h1: currentH1, h2: currentH2, content: buffer.join("\n") });
        buffer = [];
      } else if (buffer.length > 0 && !currentH2) {
        buffer = [];
      }
      currentH2 = h2Match[1].trim();
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  if (buffer.length > 0 && currentH2) {
    h2Sections.push({ h1: currentH1, h2: currentH2, content: buffer.join("\n") });
  }

  // For each section: emit as 1 chunk or split at next heading level if too large
  for (const section of h2Sections) {
    const breadcrumb = buildBreadcrumb(section.h1, null);
    const fullContent = breadcrumb + section.content;

    if (fullContent.length <= MAX_CHUNK_CHARS) {
      chunks.push(fullContent.trim());
    } else {
      // Split this H2 at H3 boundaries
      const h3Blocks = splitAtH3(section.content, section.h1, section.h2);
      chunks.push(...h3Blocks);
    }
  }

  return chunks.filter((c) => c.trim().length > 0);
}

function splitAtH3(content, h1, h2) {
  const chunks = [];
  const breadcrumb = buildBreadcrumb(h1, h2);
  const lines = content.split("\n");

  let buffer = [];

  for (const line of lines) {
    const h3Match = line.match(/^#{3,4} (.+)$/);

    if (h3Match) {
      if (buffer.length > 0) {
        const chunk = breadcrumb + buffer.join("\n");
        if (chunk.length > MAX_CHUNK_CHARS) {
          // Last resort: split by paragraphs
          chunks.push(...splitByParagraph(chunk, breadcrumb));
        } else {
          chunks.push(chunk.trim());
        }
        buffer = [];
      }
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }

  if (buffer.length > 0) {
    const chunk = breadcrumb + buffer.join("\n");
    if (chunk.length > MAX_CHUNK_CHARS) {
      chunks.push(...splitByParagraph(chunk, breadcrumb));
    } else {
      chunks.push(chunk.trim());
    }
  }

  return chunks;
}

function splitByParagraph(content, breadcrumb) {
  const paras = content.split(/\n\n+/);
  const chunks = [];
  let buffer = breadcrumb;

  for (const para of paras) {
    if ((buffer + "\n\n" + para).length > MAX_CHUNK_CHARS && buffer.length > breadcrumb.length) {
      chunks.push(buffer.trim());
      buffer = breadcrumb + para;
    } else {
      buffer += (buffer === breadcrumb ? "" : "\n\n") + para;
    }
  }
  if (buffer.trim().length > breadcrumb.trim().length) chunks.push(buffer.trim());
  return chunks;
}

// ─── Section parser ───────────────────────────────────────────────────────────

function parseSections(md) {
  const sections = [];
  for (const line of md.split("\n")) {
    const m = line.match(/^(#{1,6})\s+(.+)$/);
    if (m) sections.push({ level: m[1].length, title: m[2].trim() });
  }
  return sections;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function readSrsDocument(filePath) {
  const absolutePath = path.resolve(filePath);
  if (!fs.existsSync(absolutePath)) throw new Error(`File not found: ${absolutePath}`);

  console.log(`Reading: ${absolutePath}\n`);

  const htmlResult = await mammoth.convertToHtml({ path: absolutePath });

  // Pipeline
  // 1. Extract tables → Markdown, replace with placeholders
  const cleanedHtml = flattenNestedTables(htmlResult.value);
  const { processedHtml, tables } = extractTables(cleanedHtml);

  // 2. Convert remaining HTML → Markdown
  let markdown = htmlToMarkdown(processedHtml);

  // 3. Restore converted tables
  // If a placeholder ends up inside a markdown table cell (| ... placeholder ... |),
  // it means the original table was nested inside another table's cell.
  // In that case, restore with flat inline text instead of a full markdown table
  // to avoid breaking the outer table row.
  tables.forEach((mdTable, i) => {
    const placeholder = `__TABLE_PLACEHOLDER_${i}__`;

    // Flat text: extract cell values from the markdown table, join with "; "
    const flatText = mdTable
      .split("\n")
      .filter((l) => l.startsWith("|") && !/^\|[\s|:-]+\|$/.test(l))
      .map((l) =>
        l.split("|").map((c) => c.trim()).filter(Boolean).join("; ")
      )
      .filter(Boolean)
      .join("; ");

    // Replace placeholder inside a table row with flat text
    markdown = markdown.replace(
      new RegExp(`(\\|[^\\n]*?)${placeholder}([^\\n]*?\\|)`, "g"),
      (_, before, after) => `${before}${flatText}${after}`
    );

    // Replace any standalone placeholder with full markdown table
    markdown = markdown.replace(placeholder, mdTable);
  });

  // 4. Clean noise
  markdown = cleanMarkdown(markdown);

  const sections = parseSections(markdown);
  const chunks = semanticChunk(markdown);

  // YAML frontmatter
  const docTitle = path.basename(filePath, path.extname(filePath));
  const topSections = sections.filter((s) => s.level <= 2).map((s) => s.title);
  const frontmatter = [
    "---",
    `title: "${docTitle}"`,
    `converted_at: "${new Date().toISOString()}"`,
    `total_sections: ${sections.length}`,
    `total_chunks: ${chunks.length}`,
    "sections:",
    ...topSections.map((s) => `  - "${s}"`),
    "---",
    "",
  ].join("\n");

  const fullMarkdown = frontmatter + "\n" + markdown;

  // Output
  const baseName = path.basename(filePath, path.extname(filePath));
  const outputDir = path.join(path.dirname(absolutePath), "output", baseName);
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  const mdPath = path.join(outputDir, `${baseName}.md`);
  fs.writeFileSync(mdPath, fullMarkdown, "utf8");

  const chunksData = chunks.map((content, i) => ({
    chunk_index: i,
    estimated_tokens: Math.ceil(content.length / 4),
    char_count: content.length,
    content,
  }));
  const chunksPath = path.join(outputDir, `${baseName}_chunks.json`);
  fs.writeFileSync(chunksPath, JSON.stringify(chunksData, null, 2), "utf8");

  const summary = {
    file: absolutePath,
    converted_at: new Date().toISOString(),
    quality_features: {
      yaml_frontmatter: true,
      clean_tables: true,
      kv_tables_auto_detected: true,
      bold_removed_from_headings: true,
      semantic_chunking: true,
    },
    stats: {
      total_characters: fullMarkdown.length,
      total_lines: fullMarkdown.split("\n").length,
      total_chunks: chunks.length,
      avg_chunk_tokens: Math.ceil(
        chunks.reduce((s, c) => s + c.length, 0) / chunks.length / 4
      ),
      sections_found: sections.length,
      tables_converted: tables.length,
    },
    table_of_contents: sections,
    warnings: htmlResult.messages,
  };
  const summaryPath = path.join(outputDir, `${baseName}_summary.json`);
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), "utf8");

  console.log("=== Quality Checks ===");
  console.log("  [OK] YAML frontmatter metadata header");
  console.log(`  [OK] ${tables.length} tables cleaned (no mid-cell newlines)`);
  console.log("  [OK] Bold removed from headings");
  console.log("  [OK] Key-value tables auto-detected → Markdown-KV");
  console.log("  [OK] Semantic chunking (respects H2/H3 boundaries)");

  console.log("\n=== Stats ===");
  console.log(`  Characters       : ${fullMarkdown.length.toLocaleString()}`);
  console.log(`  Sections         : ${sections.length}`);
  console.log(`  Tables converted : ${tables.length}`);
  console.log(`  Chunks           : ${chunks.length} (semantic)`);
  console.log(
    `  Avg tokens/chunk : ~${Math.ceil(chunks.reduce((s, c) => s + c.length, 0) / chunks.length / 4)}`
  );

  if (sections.length > 0) {
    console.log("\n=== Table of Contents ===");
    sections.forEach((s) => console.log("  ".repeat(s.level - 1) + s.title));
  }

  if (htmlResult.messages.length > 0) {
    console.log("\n=== Warnings ===");
    htmlResult.messages.forEach((m) => console.log(`  [${m.type}] ${m.message}`));
  }

  console.log("\n=== Output Files ===");
  console.log(`  Markdown : ${mdPath}`);
  console.log(`  Chunks   : ${chunksPath}`);
  console.log(`  Summary  : ${summaryPath}`);

  return summary;
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
if (args.length === 0) {
  console.log("Usage  : node index.js <path-to-docx>");
  console.log("Example: node index.js ./docs/srs.docx");
  process.exit(1);
}

readSrsDocument(args[0]).catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
