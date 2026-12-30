const today = new Date();
today.setHours(0, 0, 0, 0);

// Requests open up to this many months ahead. Keep in step with MONTHS_AHEAD in Code.gs.
const monthsAhead = 18;
const lastDate = new Date(today.getFullYear(), today.getMonth() + monthsAhead + 1, 0);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let visibleYear = today.getFullYear();
let visibleMonth = today.getMonth();
let selectedDate = '';
let bookedDates = new Set();

const monthLabel = document.querySelector('#calendar-month');
const daysContainer = document.querySelector('#calendar-days');
const previousMonthButton = document.querySelector('#previous-month');
const nextMonthButton = document.querySelector('#next-month');
const calendarFootnote = document.querySelector('#calendar-footnote');
const eventDateInput = document.querySelector('#event-date');
const selectedDateLabel = document.querySelector('#selected-date');
const formMessage = document.querySelector('#form-message');
const bookingForm = document.querySelector('#booking-request');
const submitButton = bookingForm.querySelector('button[type="submit"]');
const bookingDone = document.querySelector('#booking-done');
const menuToggle = document.querySelector('.menu-toggle');
const primaryNavigation = document.querySelector('#primary-navigation');
const siteIntro = document.querySelector('#site-intro');
const enterSiteButton = document.querySelector('#enter-site');

/* ---------- Opening page ---------- */

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

enterSiteButton.addEventListener('click', async () => {
  if (siteIntro.classList.contains('is-pulling')) return;
  if (!reducedMotion.matches) {
    siteIntro.classList.add('is-pulling');
    await wait(550);
    bringHeadlineIntoFocus();
    await wait(600);
  }
  if (siteIntro.open) siteIntro.close();
});

// Also runs when someone presses Escape to skip the opening page.
siteIntro.addEventListener('close', () => {
  bringHeadlineIntoFocus();
  try {
    sessionStorage.setItem('introSeen', 'yes');
  } catch {}
  document.querySelector('#hero-title').focus({ preventScroll: true });
});

/* ---------- Headline coming into focus ---------- */

const heroTitle = document.querySelector('#hero-title');

// Wraps each word so the headline can sharpen word by word. Keeps the spaces and the <em>.
function splitIntoWords(heading) {
  const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  let count = 0;
  textNodes.forEach((node) => {
    const pieces = node.textContent.split(/(\s+)/).map((piece) => {
      if (!piece.trim()) return piece;
      const word = document.createElement('span');
      word.className = 'focus-word';
      word.style.setProperty('--word', count);
      word.textContent = piece;
      count += 1;
      return word;
    });
    node.replaceWith(...pieces);
  });
}

function bringHeadlineIntoFocus() {
  heroTitle.classList.add('is-sharp');
}

if (!reducedMotion.matches) {
  splitIntoWords(heroTitle);
  heroTitle.classList.add('focus-heading');
}

// With no opening page to wait for, start once the blurred headline has been drawn.
if (!siteIntro.open) setTimeout(bringHeadlineIntoFocus, 100);

/* ---------- Helpers and published content ---------- */

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateFromInput(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function displayDate(date) {
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function renderPublishedPhotos(photos) {
  const grid = document.querySelector('#gallery-grid');
  const note = document.querySelector('.gallery-note');
  const sampleCards = Array.from(grid.children);
  const publishedPhotos = photos.slice(0, 6);
  grid.replaceChildren();
  publishedPhotos.forEach((photo) => {
    const figure = document.createElement('figure');
    const image = document.createElement('img');
    const caption = document.createElement('figcaption');
    const kicker = document.createElement('span');
    const title = document.createElement('strong');

    figure.className = 'gallery-card lift';
    figure.tabIndex = 0;
    image.src = photo.url;
    image.alt = photo.alt_text;
    image.loading = 'lazy';
    caption.className = 'gallery-label';
    kicker.textContent = 'A moment worth keeping';
    title.textContent = photo.caption || 'Celebration memories';
    caption.append(kicker, title);
    figure.append(image, caption);
    grid.append(figure);
  });
  const remainingSlots = Math.max(0, 6 - publishedPhotos.length);
  sampleCards.slice(0, remainingSlots).forEach((card) => grid.append(card));
  note.hidden = remainingSlots === 0;
}

function renderPublishedReviews(reviews) {
  const grid = document.querySelector('#review-grid');
  const note = document.querySelector('.review-placeholder-note');
  grid.replaceChildren();
  reviews.forEach((review) => {
    const article = document.createElement('article');
    const rating = document.createElement('div');
    const quote = document.createElement('blockquote');
    const author = document.createElement('div');
    const initial = document.createElement('span');
    const label = document.createElement('span');

    article.className = 'review-card';
    rating.className = 'review-status';
    rating.setAttribute('aria-label', `${review.rating} out of 5 stars`);
    rating.textContent = `${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}`;
    quote.textContent = `“${review.quote}”`;
    author.className = 'review-author';
    initial.className = 'review-author-mark';
    initial.setAttribute('aria-hidden', 'true');
    initial.textContent = review.client_name.trim().charAt(0).toUpperCase();
    label.textContent = `${review.client_name} · ${review.event_type}`;
    author.append(initial, label);
    article.append(rating, quote, author);
    grid.append(article);
  });
  note.hidden = true;
}

async function loadPublishedContent() {
  try {
    const response = await fetch('/api/public-content');
    if (!response.ok) throw new Error(`Content request failed (${response.status}).`);
    const content = await response.json();
    if (Array.isArray(content.photos) && content.photos.length > 0) {
      renderPublishedPhotos(content.photos);
    }
    if (Array.isArray(content.reviews) && content.reviews.length > 0) {
      renderPublishedReviews(content.reviews);
    }
  } catch (error) {
    console.warn(
      'Public content could not be loaded from the local management server.',
      error,
    );
  }
}

/* ---------- Availability calendar ---------- */

function dateProblem(dateValue) {
  const date = dateFromInput(dateValue);
  if (date < today) return 'Please choose a future date.';
  if (date > lastDate) return `We take requests up to ${monthsAhead} months ahead.`;
  if (bookedDates.has(dateValue)) return 'That date is already booked. Please choose another.';
  return '';
}

function renderCalendar() {
  const firstOfMonth = new Date(visibleYear, visibleMonth, 1);
  const daysInMonth = new Date(visibleYear, visibleMonth + 1, 0).getDate();

  monthLabel.textContent = firstOfMonth.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
  previousMonthButton.disabled = firstOfMonth <= today;
  nextMonthButton.disabled = new Date(visibleYear, visibleMonth + 1, 1) > lastDate;
  daysContainer.replaceChildren();

  for (let blank = 0; blank < firstOfMonth.getDay(); blank += 1) {
    const emptyCell = document.createElement('span');
    emptyCell.setAttribute('aria-hidden', 'true');
    daysContainer.append(emptyCell);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(visibleYear, visibleMonth, day);
    const dateValue = localDateString(date);
    const isPast = date < today;
    const isBooked = !isPast && bookedDates.has(dateValue);
    const button = document.createElement('button');
    const number = document.createElement('span');
    const status = document.createElement('span');

    button.type = 'button';
    button.className = 'calendar-day';
    button.classList.add(isBooked ? 'is-booked' : isPast ? 'is-past' : 'is-open');
    if (dateValue === selectedDate) button.classList.add('is-selected');
    if (dateValue === localDateString(today)) button.classList.add('is-today');
    button.disabled = isBooked || isPast;
    button.setAttribute('aria-pressed', String(dateValue === selectedDate));
    button.setAttribute(
      'aria-label',
      `${displayDate(date)}, ${isBooked ? 'booked' : isPast ? 'in the past' : 'open'}`,
    );

    number.className = 'calendar-day-number';
    number.textContent = String(day);
    status.className = 'calendar-day-status';
    status.textContent = isBooked ? 'Booked' : isPast ? 'Past' : 'Open';
    button.append(number, status);
    if (!button.disabled) button.addEventListener('click', () => selectDate(dateValue));
    daysContainer.append(button);
  }
}

function setSelectedDate(dateValue) {
  selectedDate = dateValue;
  selectedDateLabel.textContent = dateValue
    ? `Selected: ${displayDate(dateFromInput(dateValue))}`
    : 'Choose an open date on the calendar';
  renderCalendar();
}

function selectDate(dateValue) {
  eventDateInput.value = dateValue;
  formMessage.textContent = '';
  if (!bookingDone.hidden) showForm();
  setSelectedDate(dateValue);
  document.querySelector('#booking-form').scrollIntoView({
    behavior: reducedMotion.matches ? 'auto' : 'smooth',
    block: 'nearest',
  });
}

function changeMonth(step) {
  const target = new Date(visibleYear, visibleMonth + step, 1);
  visibleYear = target.getFullYear();
  visibleMonth = target.getMonth();
  renderCalendar();
}

previousMonthButton.addEventListener('click', () => changeMonth(-1));
nextMonthButton.addEventListener('click', () => changeMonth(1));

eventDateInput.min = localDateString(today);
eventDateInput.max = localDateString(lastDate);
eventDateInput.addEventListener('change', () => {
  const dateValue = eventDateInput.value;
  if (!dateValue) {
    setSelectedDate('');
    return;
  }
  const problem = dateProblem(dateValue);
  formMessage.textContent = problem;
  if (!problem) {
    const date = dateFromInput(dateValue);
    visibleYear = date.getFullYear();
    visibleMonth = date.getMonth();
  }
  setSelectedDate(problem ? '' : dateValue);
});

async function loadAvailability() {
  if (!SITE_CONFIG.bookingEndpoint) {
    calendarFootnote.textContent =
      'Live availability isn’t connected yet. We’ll confirm whether your date is open.';
    return;
  }
  try {
    const response = await fetch(`${SITE_CONFIG.bookingEndpoint}?action=availability`, {
      signal: AbortSignal.timeout(20000),
    });
    const result = await response.json();
    if (!Array.isArray(result.booked)) throw new Error('Unexpected availability response.');
    bookedDates = new Set(result.booked);
    calendarFootnote.textContent = 'Live availability from our booking calendar.';
    if (selectedDate && bookedDates.has(selectedDate)) {
      eventDateInput.value = '';
      formMessage.textContent = 'That date was just booked. Please choose another.';
      setSelectedDate('');
    } else {
      renderCalendar();
    }
  } catch (error) {
    console.warn('Availability could not be loaded.', error);
    calendarFootnote.textContent =
      'Live availability didn’t load. You can still send a request and we’ll check your date.';
  }
}

/* ---------- Booking request ---------- */

function showForm() {
  bookingDone.hidden = true;
  bookingForm.hidden = false;
}

bookingForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitButton.disabled) return;
  const details = Object.fromEntries(new FormData(bookingForm));
  const problem = dateProblem(details.date);
  if (problem) {
    formMessage.textContent = problem;
    return;
  }

  submitButton.disabled = true;
  formMessage.textContent = 'Sending your request…';
  const result = await sendToTeam({ type: 'booking', ...details });
  submitButton.disabled = false;

  if (!result.ok) {
    formMessage.textContent = result.error;
    if (result.refresh) loadAvailability();
    return;
  }

  formMessage.textContent = '';
  document.querySelector('#booking-done-text').textContent =
    `We’ve got your request for ${displayDate(dateFromInput(details.date))}. ` +
    `A copy is on its way to ${details.email}. When we accept, you’ll get a calendar invite ` +
    'you can say yes or no to.';
  bookingForm.reset();
  setSelectedDate('');
  bookingForm.hidden = true;
  bookingDone.hidden = false;
  bookingDone.focus();
});

document.querySelector('#booking-again').addEventListener('click', () => {
  showForm();
  document.querySelector('#guest-name').focus();
});

/* ---------- Side-to-side slides ---------- */

const storyTrack = document.querySelector('#story-track');
const storyBoxes = [...storyTrack.children];
const storyBar = document.querySelector('#story-bar');
const storyLinks = [...document.querySelectorAll('.story-links a')];
const storyPills = [...document.querySelectorAll('.story-pills button')];
const storyPrevious = document.querySelector('#story-previous');
const storyNext = document.querySelector('#story-next');
let currentBox = 0;

const boxLeft = (box) => box.offsetLeft - storyBoxes[0].offsetLeft;

function slideToBox(index, behavior = reducedMotion.matches ? 'auto' : 'smooth') {
  storyTrack.scrollTo({ left: boxLeft(storyBoxes[index]), behavior });
}

function updateCurrentBox() {
  currentBox = Math.round(storyTrack.scrollLeft / storyTrack.clientWidth);
  [storyLinks, storyPills].forEach((group) => {
    group.forEach((item, index) => {
      if (index === currentBox) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
  });
  storyPrevious.disabled = currentBox === 0;
  storyNext.disabled = currentBox === storyBoxes.length - 1;
}

// Scrolls down to the row of boxes and across to the right one, both at once.
function goToBox(box, behavior = reducedMotion.matches ? 'auto' : 'smooth') {
  const headerHeight = document.querySelector('.site-header').offsetHeight;
  window.scrollTo({
    top: storyBar.getBoundingClientRect().top + window.scrollY - headerHeight,
    behavior,
  });
  slideToBox(storyBoxes.indexOf(box), behavior);
}

// Every link to a box uses this: the top menu, the hero, the footer and the row of names.
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href^="#"]');
  const box = link && storyBoxes.find((item) => `#${item.id}` === link.getAttribute('href'));
  if (!box || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  history.replaceState(null, '', `#${box.id}`);
  goToBox(box);
  if (!storyLinks.includes(link)) box.querySelector('h2').focus({ preventScroll: true });
});

storyPills.forEach((pill, index) => pill.addEventListener('click', () => slideToBox(index)));
storyPrevious.addEventListener('click', () => slideToBox(Math.max(0, currentBox - 1)));
storyNext.addEventListener('click', () =>
  slideToBox(Math.min(storyBoxes.length - 1, currentBox + 1)),
);
storyTrack.addEventListener('scroll', updateCurrentBox, { passive: true });
// Keep the same slide in view when the window or phone turns.
window.addEventListener('resize', () => slideToBox(currentBox, 'auto'));
updateCurrentBox();

window.addEventListener('load', () => {
  const box = storyBoxes.find((item) => `#${item.id}` === location.hash);
  if (box) goToBox(box, 'auto');
});

/* ---------- Navigation ---------- */

menuToggle.addEventListener('click', () => {
  const isOpen = menuToggle.getAttribute('aria-expanded') === 'true';
  menuToggle.setAttribute('aria-expanded', String(!isOpen));
  menuToggle.setAttribute('aria-label', isOpen ? 'Open navigation menu' : 'Close navigation menu');
  primaryNavigation.classList.toggle('is-open', !isOpen);
});

primaryNavigation.addEventListener('click', (event) => {
  if (event.target instanceof HTMLAnchorElement) {
    menuToggle.setAttribute('aria-expanded', 'false');
    menuToggle.setAttribute('aria-label', 'Open navigation menu');
    primaryNavigation.classList.remove('is-open');
  }
});

document.querySelector('#current-year').textContent = String(new Date().getFullYear());
renderCalendar();
loadAvailability();
loadPublishedContent();
