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

  if (!title && linkEl) {
    title = cleanText(linkEl.getAttribute("title"));
  }
  if (!title) {
    title =
      cleanText(document.querySelector('meta[name="dc.title"]')?.content) ||
      cleanText(document.querySelector("h1")?.textContent) ||
      (linkEl ? cleanText(linkEl.textContent) : "") ||
      cleanText(document.title).replace(/^The Project Gutenberg eBook of\s*/i, "") ||
      window.location.href;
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
  const ariaLabel = cleanText(linkEl.getAttribute("aria-label"));

  return (
    /read\s*online/i.test(text) ||
    /read\s*online/i.test(titleAttr) ||
    /read\s*online/i.test(ariaLabel) ||
    /\/cache\/epub\/\d+\/pg\d+.*\.html/i.test(href) ||
    (/\/files\/\d+\//.test(href) && /\.html?$/i.test(href)) ||
    /\/ebooks\/\d+\.html\.images/i.test(href)
  );
}

function isBookReaderPage() {
  const href = window.location.href;
  return (
    /\/cache\/epub\/\d+\/pg\d+.*\.html/i.test(href) ||
    (/\/files\/\d+\//.test(href) && /\.html?$/i.test(href)) ||
    /\/ebooks\/\d+\.html\.images/i.test(href)
  );
}

async function recordBookFromLink(link) {
  const href = link.href.split("#")[0];
  const id = getBookIdFromUrl(href);
  const { title, author, formattedLabel } = extractTitleAndAuthor(link);

  const { books = [] } = await storage.get("books");
  const existingIndex = books.findIndex(
    (b) => b.url.split("#")[0] === href || b.id === id
  );

  if (existingIndex === -1) {
    books.push({
      id,
      title,
      author,
      label: formattedLabel,
      url: link.href,
      clickedAt: new Date().toISOString(),
      Bookmark: {
        Target: null
      }
    });
    await storage.set({ books });
  } else {
    const existing = books[existingIndex];
    if (title && (!existing.title || existing.title === existing.url)) {
      existing.title = title;
    }
    if (author && !existing.author) {
      existing.author = author;
    }
    if (formattedLabel && (!existing.label || existing.label === existing.url)) {
      existing.label = formattedLabel;
    }
    await storage.set({ books });
  }
}

function handleReadOnlineEvent(event) {
  const link = event.target.closest("a[href]");
  if (!link || !isReadOnlineLink(link)) return;
  recordBookFromLink(link);
}

// Capture both pointerdown and click so mobile/desktop navigations don't preempt storage writes
document.addEventListener("pointerdown", handleReadOnlineEvent, true);
document.addEventListener("click", handleReadOnlineEvent, true);

// Ensure reader pages opened via any path still have a book record with title/author
async function ensureCurrentBookRecorded() {
  if (!isBookReaderPage()) return;
  const baseUrl = window.location.href.split("#")[0];
  const id = getBookIdFromUrl(baseUrl);
  const { title, author, formattedLabel } = extractTitleAndAuthor(null);

  const { books = [] } = await storage.get("books");
  const idx = books.findIndex(
    (b) => b.url.split("#")[0] === baseUrl || b.id === id
  );

  if (idx === -1) {
    books.push({
      id,
      title,
      author,
      label: formattedLabel,
      url: baseUrl,
      clickedAt: new Date().toISOString(),
      Bookmark: {
        Target: null
      }
    });
    await storage.set({ books });
  }
}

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

let isRestoringScroll = false;

function findHeadingByChapterText(chapterText) {
  if (!chapterText) return null;
  const normalized = cleanText(chapterText).toLowerCase();
  const headings = getChapterHeadings();
  return (
    headings.find((el) => cleanText(el.textContent).toLowerCase() === normalized) ||
    headings.find((el) => normalized.endsWith(cleanText(el.textContent).toLowerCase())) ||
    null
  );
}

function applyScrollTarget(jump) {
  let el = null;
  if (jump.anchor) {
    el = document.getElementById(jump.anchor);
  }
  if (!el && jump.chapter) {
    el = findHeadingByChapterText(jump.chapter);
  }

  if (el) {
    el.scrollIntoView({ behavior: "instant", block: "start" });
    return;
  }
  if (typeof jump.scrollY === "number" && jump.scrollY > 0) {
    window.scrollTo({ top: jump.scrollY, behavior: "instant" });
  }
}

async function restorePendingJumpIfAny() {
  const { pendingJump } = await storage.get("pendingJump");
  if (!pendingJump) return;

  const ageMs = Date.now() - (pendingJump.createdAt || 0);
  if (ageMs > 30000) {
    await storage.remove("pendingJump");
    return;
  }

  const currentBase = window.location.href.split("#")[0];
  const currentId = getBookIdFromUrl(currentBase);
  if (pendingJump.baseUrl !== currentBase && pendingJump.bookId !== currentId) {
    return;
  }

  isRestoringScroll = true;
  await storage.remove("pendingJump");

  const runPasses = () => {
    requestAnimationFrame(() => applyScrollTarget(pendingJump));
    setTimeout(() => applyScrollTarget(pendingJump), 250);
    setTimeout(() => applyScrollTarget(pendingJump), 800);
    setTimeout(() => {
      applyScrollTarget(pendingJump);
      isRestoringScroll = false;
    }, 1500);
  };

  if (document.readyState === "complete") {
    runPasses();
  } else {
    window.addEventListener("load", runPasses, { once: true });
  }
}

function observeChaptersAutomatically() {
  const headings = getChapterHeadings();
  if (!headings.length) return;

  const multiWork = isMultiWorkEdition();

  const observer = new IntersectionObserver(
    (entries) => {
      if (isRestoringScroll) return;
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

async function init() {
  await ensureCurrentBookRecorded();
  await restorePendingJumpIfAny();
  observeChaptersAutomatically();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

window.addEventListener("pageshow", () => {
  ensureCurrentBookRecorded();
  restorePendingJumpIfAny();
});