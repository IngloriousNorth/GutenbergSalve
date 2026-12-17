const storage = browser.storage.local;

function getBookIdFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/(\d+)/);
    return match ? match[1] : urlStr;
  } catch {
    return urlStr;
  }
}

function cleanText(str) {
  return (str || "").replace(/\s+/g, " ").trim();
}

function extractTitleAndAuthor(linkEl) {
  let title = "";
  let author = "";

  const rows = document.querySelectorAll("table.bibrec tr, tr");
  for (const row of rows) {
    const th = cleanText(row.querySelector("th")?.textContent).toLowerCase();
    const td = cleanText(row.querySelector("td")?.textContent);
    if (!td) continue;

    if (!title && th === "title") {
      title = td;
    } else if (!author && (th === "author" || th.startsWith("author"))) {
      author = td.replace(/\s*\([^)]*\)\s*/g, "").trim();
    }
  }

  if (!title) {
    title =
      cleanText(linkEl.getAttribute("title")) ||
      cleanText(document.querySelector('meta[name="dc.title"]')?.content) ||
      cleanText(document.querySelector("h1")?.textContent) ||
      cleanText(linkEl.textContent) ||
      linkEl.href;
  }

  if (!author) {
    const authorLink = document.querySelector(
      'table.bibrec a[href*="/ebooks/author/"], a[href*="/ebooks/author/"]'
    );
    author =
      cleanText(authorLink?.textContent) ||
      cleanText(document.querySelector('meta[name="dc.creator"]')?.content) ||
      "";
  }

  const formattedLabel = author ? `${title} - ${author}` : title;
  return { title, author, formattedLabel };
}

function isReadOnlineLink(linkEl) {
  const href = linkEl.href || "";
  if (!/gutenberg\.org/i.test(href)) return false;

  const text = cleanText(linkEl.textContent);
  const titleAttr = cleanText(linkEl.getAttribute("title"));

  return (
    /read\s*online/i.test(text) ||
    /read\s*online/i.test(titleAttr) ||
    /\/cache\/epub\/\d+\/pg\d+.*\.html/i.test(href) ||
    (/\/files\/\d+\//.test(href) && /\.html?$/i.test(href)) ||
    /\/ebooks\/\d+\.html\.images/i.test(href)
  );
}

// 1. Automatically record any "Read online" link clicked on gutenberg.org
document.addEventListener(
  "click",
  async (event) => {
    const link = event.target.closest("a[href]");
    if (!link || !isReadOnlineLink(link)) return;

    const href = link.href;
    const id = getBookIdFromUrl(href);
    const { title, author, formattedLabel } = extractTitleAndAuthor(link);

    const { books = [] } = await storage.get("books");
    const existingIndex = books.findIndex((b) => b.url === href || b.id === id);

    if (existingIndex === -1) {
      books.push({
        id,
        title,
        author,
        label: formattedLabel,
        url: href,
        clickedAt: new Date().toISOString(),
        Bookmark: {
          Target: null
        }
      });
      await storage.set({ books });
    } else {
      books[existingIndex].title = title;
      books[existingIndex].author = author;
      books[existingIndex].label = formattedLabel;
      await storage.set({ books });
    }
  },
  true
);

// 2. Detect multi-work collections / compilations / complete works
function isMultiWorkEdition() {
  const pageTitle = document.title || "";
  const h1Text = cleanText(document.querySelector("h1")?.textContent);
  const combined = `${pageTitle} ${h1Text}`;
  return /(complete\s+works|collected\s+works|selected\s+works|anthology|compilation|edited\s+by|omnibus|treasury|miscellany)/i.test(
    combined
  );
}

function isSectionOrChapterLabel(text) {
  return /^(chapter|book|part|section|letter|stave|act|scene|canto|volume|poem|essay|story|tale|paper|no\.|i+|v|x)\b/i.test(
    text
  );
}

function looksLikeWorkTitle(text, tagName) {
  if (!text || text.length > 140) return false;
  if (/^(project gutenberg|contents|table of contents|introduction|preface|index|notes|appendix|glossary)\b/i.test(text)) {
    return false;
  }
  if (/^(chapter|book|part|section|letter|stave|act|scene|canto|volume)\s+[ivxlcdm0-9]+\b/i.test(text)) {
    return false;
  }

  const isAllCaps =
    text === text.toUpperCase() && /[A-Z]{3}/.test(text) && text.length >= 4;
  return ["H1", "H2"].includes(tagName) || isAllCaps;
}

function findEnclosingWork(headings, currentIndex) {
  for (let i = currentIndex - 1; i >= 0; i--) {
    const el = headings[i];
    const text = cleanText(el.textContent);
    if (looksLikeWorkTitle(text, el.tagName)) {
      return text;
    }
  }
  return null;
}

function getChapterHeadings() {
  const candidates = Array.from(
    document.querySelectorAll("h1, h2, h3, h4, p, div")
  );

  return candidates.filter((el) => {
    if (el.children.length > 3) return false;
    const text = cleanText(el.textContent);
    if (!text || text.length > 160) return false;

    const tag = el.tagName;
    if (["H1", "H2", "H3", "H4"].includes(tag)) return true;

    return isSectionOrChapterLabel(text);
  });
}

// 3. Automatically update Bookmark.Target when a chapter/section scrolls past
async function setBookmarkTarget(target) {
  const currentUrl = window.location.href.split("#")[0];
  const currentId = getBookIdFromUrl(currentUrl);

  const { books = [] } = await storage.get("books");
  const idx = books.findIndex(
    (b) =>
      b.url.split("#")[0] === currentUrl ||
      currentUrl.startsWith(b.url.split("#")[0]) ||
      b.id === currentId
  );

  if (idx === -1) return;

  const prev = books[idx].Bookmark?.Target;
  if (
    prev &&
    prev.chapter === target.chapter &&
    Math.abs((prev.scrollY || 0) - target.scrollY) < 40
  ) {
    return;
  }

  books[idx].Bookmark = {
    ...(books[idx].Bookmark || {}),
    Target: target
  };

  await storage.set({ books });
}

function observeChaptersAutomatically() {
  const headings = getChapterHeadings();
  if (!headings.length) return;

  const multiWork = isMultiWorkEdition();

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting && entry.boundingClientRect.top <= 0) {
          const el = entry.target;
          const index = headings.indexOf(el);
          const sectionText = cleanText(el.textContent);
          const anchor = el.id ? `#${el.id}` : null;

          let work = null;
          let chapterDisplay = sectionText;

          if (multiWork || isSectionOrChapterLabel(sectionText)) {
            work = findEnclosingWork(headings, index);
            if (work && work.toLowerCase() !== sectionText.toLowerCase()) {
              chapterDisplay = `${work} — ${sectionText}`;
            }
          }

          setBookmarkTarget({
            chapter: chapterDisplay,
            section: sectionText,
            work,
            anchor,
            scrollY: Math.round(window.scrollY),
            url: window.location.href.split("#")[0],
            updatedAt: new Date().toISOString()
          });
        }
      }
    },
    {
      root: null,
      rootMargin: "0px",
      threshold: 0
    }
  );

  headings.forEach((h) => observer.observe(h));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", observeChaptersAutomatically);
} else {
  observeChaptersAutomatically();
}