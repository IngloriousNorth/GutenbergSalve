const storage = browser.storage.local;

function getBookDisplayName(book) {
  if (book.label) return book.label;
  if (book.title && book.author) return `${book.title} - ${book.author}`;
  return book.title || book.url;
}

function buildJumpUrl(book) {
  const baseUrl = book.url.split("#")[0];
  const target = book.Bookmark && book.Bookmark.Target;
  if (target && target.anchor) {
    return `${baseUrl}${target.anchor.startsWith("#") ? target.anchor : `#${target.anchor}`}`;
  }
  return baseUrl;
}

async function getActiveTab() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  if (tabs && tabs[0]) return tabs[0];
  const fallback = await browser.tabs.query({ active: true });
  return fallback && fallback[0];
}

async function clearHistory() {
  await storage.clear();
  await render();
}

async function openBook(book) {
  const target = book.Bookmark && book.Bookmark.Target;
  const baseUrl = book.url.split("#")[0];
  const jumpUrl = buildJumpUrl(book);
  const scrollY = target && typeof target.scrollY === "number" ? target.scrollY : 0;
  const anchor = target && target.anchor ? target.anchor.replace(/^#/, "") : null;

  // Store a one-shot jump request so content.js can scroll reliably after Android layout/images settle
  await storage.set({
    pendingJump: {
      baseUrl,
      bookId: book.id,
      anchor,
      scrollY,
      chapter: target && target.chapter ? target.chapter : null,
      createdAt: Date.now()
    }
  });

  const tab = await getActiveTab();
  if (tab && tab.id != null) {
    await browser.tabs.update(tab.id, { url: jumpUrl });
  } else {
    await browser.tabs.create({ url: jumpUrl });
  }

  // Close the popup so Firefox for Android doesn't leave it stuck over the page
  setTimeout(() => {
    try {
      window.close();
    } catch (_) {}
  }, 60);
}

async function render() {
  const listEl = document.getElementById("list");
  const { books = [] } = await storage.get("books");

  if (!books.length) {
    listEl.textContent = 'No "Read online" links clicked yet.';
    return;
  }

  listEl.innerHTML = "";
  for (const book of books) {
    const target = book.Bookmark && book.Bookmark.Target;
    const chapterText =
      target && target.chapter
        ? `Position: ${target.chapter}`
        : "Position: Not scrolled past yet";

    const row = document.createElement("div");
    row.className = "book";

    const link = document.createElement("a");
    link.className = "book-link";
    link.textContent = getBookDisplayName(book);
    link.href = buildJumpUrl(book);

    const chap = document.createElement("div");
    chap.className = "chapter";
    chap.textContent = chapterText;

    const handleActivate = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openBook(book);
    };

    link.addEventListener("click", handleActivate);
    row.addEventListener("click", handleActivate);

    row.appendChild(link);
    row.appendChild(chap);
    listEl.appendChild(row);
  }
}

document.getElementById("clear-btn").addEventListener("click", clearHistory);
render();