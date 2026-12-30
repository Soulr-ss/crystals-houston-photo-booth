/**
 * Booking back end for Crystals Houston Photo Booth.
 * Runs free inside your Google account. Setup steps are in HOW-TO.txt.
 *
 * 1. A client sends the form: they get a "request received" email, you get Accept / Decline.
 * 2. You accept: the event goes on the booking calendar and the client gets a normal
 *    Google Calendar invite, plus a confirmation email.
 * 3. You decline: the client gets a polite email and the date stays open.
 *
 * Functions ending in _ are private. Visitors to the review page can only call the others,
 * so keep the underscore on anything new unless the page needs it.
 */

const OWNER_EMAIL = 'gcave1707@gmail.com';
const BUSINESS_NAME = 'Crystals Houston Photo Booth';
const CALENDAR_NAME = 'Photo Booth Bookings';
const TIME_ZONE = 'America/Chicago';
const MONTHS_AHEAD = 18;
const MAX_MESSAGES_PER_DAY = 30; // Personal Gmail accounts can email about 100 people a day.
const EVENT_TYPES = [
  'Wedding',
  'Birthday party',
  'Quinceañera',
  'Christmas party',
  'Graduation',
  'Baby shower',
  'Bridal shower',
  'Prom or school event',
  'Anniversary or family reunion',
  'Corporate or brand event',
  'Community or special event',
  'Other celebration',
];

/** Run this once from the editor. Safe to run again. */
function setup() {
  const properties = PropertiesService.getScriptProperties();
  const savedId = properties.getProperty('CALENDAR_ID');
  if (savedId && CalendarApp.getCalendarById(savedId)) return;
  const calendar = CalendarApp.createCalendar(CALENDAR_NAME, { timeZone: TIME_ZONE });
  properties.setProperty('CALENDAR_ID', calendar.getId());
}

/* ---------- Web requests ---------- */

function doGet(e) {
  if (e.parameter.action === 'availability') return json_({ booked: bookedDates_() });
  if (e.parameter.action === 'review') return reviewPage_(e.parameter);
  return HtmlService.createHtmlOutput('The booking service is running.');
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    if (data.website) return json_({ ok: true }); // Hidden field that only bots fill in.
    if (data.type === 'booking') return json_(receiveBooking_(data));
    if (data.type === 'contact') return json_(receiveContact_(data));
    return json_({ ok: false, error: 'Unknown request.' });
  } catch (error) {
    console.error(error);
    return json_({
      ok: false,
      error: `Something went wrong on our side. Please email ${OWNER_EMAIL}.`,
    });
  }
}

function receiveBooking_(data) {
  const checked = checkBooking_(data);
  if (checked.error) return { ok: false, error: checked.error };
  const request = checked.request;

  return withLock_(() => {
    if (isTaken_(request)) {
      return {
        ok: false,
        refresh: true,
        error: 'That date was just booked. Please choose another.',
      };
    }

    // Sending the same request twice (a double click, a retry) should not email everyone again.
    const pending = pendingRequests_();
    const repeat = pending.some(
      (other) =>
        other.email === request.email &&
        other.date === request.date &&
        other.start === request.start &&
        other.hours === request.hours,
    );
    if (repeat) return { ok: true };
    if (!underDailyLimit_()) return tooBusy_();

    saveRequest_(request);
    try {
      emailOwnerRequest_(request);
    } catch (error) {
      // Without this email nobody would see the request, so let the client try again.
      PropertiesService.getScriptProperties().deleteProperty(`request_${request.id}`);
      throw error;
    }
    try {
      send_(
        request.email,
        `We got your request for ${prettyDate_(request)}`,
        `Hi ${request.name},`,
        [
          'Thanks for asking us to be part of your celebration. Here is what you sent us.',
          'Your date is not reserved yet. When we accept, you will get a calendar invite.',
        ],
        clientDetails_(request),
      );
    } catch (error) {
      console.error(error); // The owner already has the request, so it still counts as sent.
    }
    return { ok: true };
  });
}

function receiveContact_(data) {
  const name = cleanLine_(data.name, 80);
  const email = cleanLine_(data.email, 200).toLowerCase();
  const message = String(data.message || '').trim().slice(0, 2000);
  if (!name || !message) return { ok: false, error: 'Please add your name and a message.' };
  if (!isEmail_(email)) return { ok: false, error: 'Please check your email address.' };

  return withLock_(() => {
    if (!underDailyLimit_()) return tooBusy_();
    send_(
      OWNER_EMAIL,
      `Website message from ${name}`,
      `Message from ${name}`,
      ['Reply to this email to answer them.'],
      [
        ['Email', email],
        ['Message', message],
      ],
      { replyTo: email },
    );
    return { ok: true };
  });
}

/* ---------- Accepting and declining ---------- */

/** Called by the buttons on the review page. The token keeps strangers out. */
function decide(id, token, decision) {
  return withLock_(() => {
    const request = findRequest_(id, token);
    if (!request) return { ok: false, message: 'This request was not found. It may have expired.' };
    if (request.status !== 'pending') {
      return { ok: false, message: `You already ${request.status} this request.` };
    }

    if (decision === 'accept') {
      if (times_(request).start < new Date()) {
        return { ok: false, message: 'This event time has already passed.' };
      }
      if (isTaken_(request)) {
        return {
          ok: false,
          message:
            'Your booking calendar already has something on this date. Remove it first, or decline this request.',
        };
      }
      addToCalendar_(request);
      closeRequest_(request, 'accepted');
      return tellClient_(
        request,
        `You're booked for ${prettyDate_(request)}`,
        [
          'Your date is confirmed and we can’t wait to celebrate with you.',
          'You will also get a calendar invite. Choose Yes to add it to your calendar.',
        ],
        `Booked. The event is on your calendar and ${request.name} has been sent an invite.`,
      );
    }

    if (decision === 'decline') {
      closeRequest_(request, 'declined');
      return tellClient_(
        request,
        `About your request for ${prettyDate_(request)}`,
        [
          'Thank you for thinking of us. Unfortunately we can’t make this date.',
          'If another date works for you, reply to this email or send a new request on our website.',
        ],
        `Declined. ${request.name} has been told and the date is still open.`,
      );
    }

    return { ok: false, message: 'Unknown choice.' };
  });
}

function tellClient_(request, subject, paragraphs, doneMessage) {
  try {
    send_(request.email, subject, `Hi ${request.name},`, paragraphs, clientDetails_(request));
    return { ok: true, message: doneMessage };
  } catch (error) {
    console.error(error);
    return {
      ok: true,
      message: `Your choice was saved, but the email to ${request.email} failed. Please contact them yourself.`,
    };
  }
}

function addToCalendar_(request) {
  const { start, end } = times_(request);
  calendar_().createEvent(`Photo booth: ${request.event} (${request.name})`, start, end, {
    guests: request.email,
    sendInvites: true,
    description: [
      `${BUSINESS_NAME}`,
      `Client: ${request.name}, ${request.email}`,
      `Package: ${request.hours} hours, $${price_(request.hours)}`,
      `Notes: ${request.notes || 'None'}`,
    ].join('\n'),
  });
  CacheService.getScriptCache().remove('booked');
}

/** Opening the link changes nothing: mail scanners open links too. Only the buttons decide. */
function reviewPage_(parameters) {
  const request = findRequest_(parameters.id, parameters.token);
  const page = (body) =>
    HtmlService.createHtmlOutput(
      `<style>
        body{font:17px/1.55 system-ui,sans-serif;color:#17324f;background:#e3f2fd;margin:0;padding:24px}
        main{max-width:520px;margin:auto;background:#fff;padding:28px;border-radius:12px}
        h1{font-size:26px;line-height:1.2;margin:0 0 12px;color:#0d47a1}
        td{padding:6px 14px 6px 0;vertical-align:top} td:first-child{color:#47627d}
        button{font:inherit;font-weight:700;padding:13px 24px;border-radius:99px;cursor:pointer;margin:18px 8px 0 0;border:2px solid #0d47a1;background:#fff;color:#0d47a1}
        button.main{background:#0d47a1;color:#fff} button:disabled{opacity:.5}
      </style><main>${body}</main>`,
    )
      .setTitle('Booking request')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');

  if (!request) return page('<h1>Request not found</h1><p>It may have expired.</p>');
  if (request.status !== 'pending') {
    return page(`<h1>Already ${escape_(request.status)}</h1><p>There is nothing left to do.</p>`);
  }

  const wantsDecline = parameters.choice === 'decline';
  const accept = `<button class="${wantsDecline ? '' : 'main'}" onclick="choose('accept')">Accept and send invite</button>`;
  const decline = `<button class="${wantsDecline ? 'main' : ''}" onclick="choose('decline')">Decline request</button>`;
  const values = JSON.stringify([request.id, request.token]);
  return page(
    `<h1>${wantsDecline ? 'Decline' : 'Accept'} this booking?</h1>
    ${detailsTable_(ownerDetails_(request))}
    <div id="buttons">${wantsDecline ? decline + accept : accept + decline}</div>
    <p id="result" role="status"></p>
    <script>
      const [id, token] = ${values};
      const result = document.getElementById('result');
      const buttons = document.querySelectorAll('button');
      const lock = (on) => buttons.forEach((button) => { button.disabled = on; });
      function choose(decision) {
        lock(true);
        result.textContent = 'Saving…';
        google.script.run
          .withSuccessHandler((answer) => {
            result.textContent = answer.message;
            if (answer.ok) document.getElementById('buttons').remove();
            else lock(false);
          })
          .withFailureHandler(() => {
            result.textContent = 'That did not go through. Check your calendar, then try again.';
            lock(false);
          })
          .decide(id, token, decision);
      }
    </script>`,
  );
}

/* ---------- Calendar ---------- */

function calendar_() {
  const id = PropertiesService.getScriptProperties().getProperty('CALENDAR_ID');
  const calendar = id && CalendarApp.getCalendarById(id);
  if (!calendar) throw new Error('Booking calendar missing. Run setup() from the editor.');
  return calendar;
}

/** Any event on the booking calendar blocks its date, including ones you add by hand. */
function bookedDates_() {
  const cache = CacheService.getScriptCache();
  const saved = cache.get('booked');
  if (saved) return JSON.parse(saved);

  const from = parseTime_(today_(), '00:00');
  const until = new Date(from);
  until.setMonth(until.getMonth() + MONTHS_AHEAD + 1);
  const dates = datesOf_(calendar_().getEvents(from, until));
  cache.put('booked', JSON.stringify(dates), 60);
  return dates;
}

function datesOf_(events) {
  const dates = new Set();
  events.forEach((event) => {
    if (!event.isAllDayEvent()) {
      dates.add(Utilities.formatDate(event.getStartTime(), TIME_ZONE, 'yyyy-MM-dd'));
      return;
    }
    // All-day dates come back as midnight in the script's own time zone; the end is exclusive.
    const day = new Date(event.getAllDayStartDate());
    const end = event.getAllDayEndDate();
    while (day < end) {
      dates.add(Utilities.formatDate(day, Session.getScriptTimeZone(), 'yyyy-MM-dd'));
      day.setDate(day.getDate() + 1);
    }
  });
  return [...dates];
}

/** Reads the calendar directly, so a cached list can never cause a double booking. */
function isTaken_(request) {
  const { start, end } = times_(request);
  const dayStart = parseTime_(request.date, '00:00');
  const dayEnd = parseTime_(request.date, '23:59');
  const calendar = calendar_();
  return (
    calendar.getEvents(start, end).length > 0 ||
    datesOf_(calendar.getEvents(dayStart, dayEnd)).includes(request.date)
  );
}

/* ---------- Checking and storing requests ---------- */

function checkBooking_(data) {
  const request = {
    id: Utilities.getUuid(),
    token: Utilities.getUuid(),
    status: 'pending',
    name: cleanLine_(data.name, 80),
    email: cleanLine_(data.email, 200).toLowerCase(),
    event: String(data.event || ''),
    date: String(data.date || ''),
    start: String(data.start || ''),
    hours: Number(data.hours),
    notes: String(data.notes || '').trim().slice(0, 1000),
  };
  // The client's name goes into an email we send, so it must not carry someone else's link.
  if (!request.name || /https?:|www\.|\//i.test(request.name)) {
    return { error: 'Please enter your name.' };
  }
  if (!isEmail_(request.email)) return { error: 'Please check your email address.' };
  if (!EVENT_TYPES.includes(request.event)) return { error: 'Please choose an event type.' };
  if (!Number.isInteger(request.hours) || request.hours < 2 || request.hours > 12) {
    return { error: 'Please choose between 2 and 12 hours.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(request.date)) return { error: 'Please choose a date.' };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(request.start)) {
    return { error: 'Please choose a start time.' };
  }
  const { start } = times_(request);
  if (Utilities.formatDate(start, TIME_ZONE, 'yyyy-MM-dd') !== request.date) {
    return { error: 'Please choose a real date.' };
  }
  const latest = new Date();
  latest.setMonth(latest.getMonth() + MONTHS_AHEAD + 1);
  if (start < new Date() || start > latest) {
    return { error: `Please choose a time in the next ${MONTHS_AHEAD} months.` };
  }
  return { request };
}

function saveRequest_(request) {
  PropertiesService.getScriptProperties().setProperty(
    `request_${request.id}`,
    JSON.stringify(request),
  );
}

/** Keeps only what the review page needs once a request is settled. */
function closeRequest_(request, status) {
  saveRequest_({ id: request.id, token: request.token, date: request.date, status });
}

/** Returns requests still waiting, and clears out any whose date has gone by. */
function pendingRequests_() {
  const properties = PropertiesService.getScriptProperties();
  const all = properties.getProperties();
  const pending = [];
  Object.keys(all)
    .filter((key) => key.startsWith('request_'))
    .forEach((key) => {
      const request = JSON.parse(all[key]);
      if (request.date < today_()) properties.deleteProperty(key);
      else if (request.status === 'pending') pending.push(request);
    });
  return pending;
}

function findRequest_(id, token) {
  const saved = PropertiesService.getScriptProperties().getProperty(`request_${id}`);
  const request = saved && JSON.parse(saved);
  return request && request.token === token ? request : null;
}

function underDailyLimit_() {
  const properties = PropertiesService.getScriptProperties();
  const [day, count] = (properties.getProperty('DAILY_COUNT') || '|0').split('|');
  const used = day === today_() ? Number(count) : 0;
  if (used >= MAX_MESSAGES_PER_DAY) return false;
  properties.setProperty('DAILY_COUNT', `${today_()}|${used + 1}`);
  return true;
}

function tooBusy_() {
  return {
    ok: false,
    error: `We’ve had a lot of requests today. Please email ${OWNER_EMAIL} instead.`,
  };
}

/* ---------- Emails ---------- */

function emailOwnerRequest_(request) {
  const link = (choice) =>
    `${ScriptApp.getService().getUrl()}?action=review&choice=${choice}&id=${request.id}&token=${request.token}`;
  send_(
    OWNER_EMAIL,
    `Booking request: ${request.event}, ${prettyDate_(request)}`,
    `${request.name} wants to book you`,
    ['Accept to add this to your booking calendar and send the client an invite.'],
    ownerDetails_(request),
    {
      replyTo: request.email,
      buttons: [
        ['Accept', link('accept'), '#0d47a1', '#ffffff'],
        ['Decline', link('decline'), '#e3f2fd', '#0d47a1'],
      ],
    },
  );
}

function send_(to, subject, heading, paragraphs, details, options) {
  const { replyTo = OWNER_EMAIL, buttons = [] } = options || {};
  const buttonHtml = buttons
    .map(
      ([label, url, background, color]) =>
        `<a href="${escape_(url)}" style="display:inline-block;margin:20px 10px 0 0;padding:13px 28px;border-radius:99px;background:${background};color:${color};font-weight:bold;text-decoration:none">${label}</a>`,
    )
    .join('');
  MailApp.sendEmail({
    to,
    subject,
    replyTo,
    name: BUSINESS_NAME,
    body: [
      heading,
      ...paragraphs,
      ...details.map(([label, value]) => `${label}: ${value}`),
      ...buttons.map(([label, url]) => `${label}: ${url}`),
      BUSINESS_NAME,
    ].join('\n\n'),
    htmlBody: `<div style="max-width:540px;font:16px/1.55 Arial,sans-serif;color:#17324f">
      <h2 style="color:#0d47a1;margin:0 0 12px">${escape_(heading)}</h2>
      ${paragraphs.map((text) => `<p style="margin:0 0 12px">${escape_(text)}</p>`).join('')}
      ${detailsTable_(details)}${buttonHtml}
      <p style="margin:24px 0 0;color:#47627d">${BUSINESS_NAME}</p></div>`,
  });
}

function clientDetails_(request) {
  return [
    ['Event', request.event],
    ['Date', prettyDate_(request)],
    ['Time', prettyTime_(request)],
    ['Package', `${request.hours} hours, $${price_(request.hours)}`],
  ];
}

function ownerDetails_(request) {
  return [
    ['Client', request.name],
    ['Email', request.email],
    ...clientDetails_(request),
    ['Notes', request.notes || 'None'],
  ];
}

function detailsTable_(details) {
  const rows = details.map(
    ([label, value]) =>
      `<tr><td style="padding:5px 16px 5px 0;color:#47627d;vertical-align:top">${escape_(label)}</td><td style="padding:5px 0">${escape_(value).replace(/\n/g, '<br>')}</td></tr>`,
  );
  return `<table style="border-collapse:collapse">${rows.join('')}</table>`;
}

/* ---------- Small helpers ---------- */

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function withLock_(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}

function price_(hours) {
  return 300 + (hours - 2) * 100;
}

function parseTime_(date, time) {
  return Utilities.parseDate(`${date} ${time}`, TIME_ZONE, 'yyyy-MM-dd HH:mm');
}

function times_(request) {
  const start = parseTime_(request.date, request.start);
  return { start, end: new Date(start.getTime() + request.hours * 3600000) };
}

function today_() {
  return Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd');
}

function prettyDate_(request) {
  return Utilities.formatDate(times_(request).start, TIME_ZONE, 'EEEE, MMMM d, yyyy');
}

function prettyTime_(request) {
  const { start, end } = times_(request);
  const show = (time) => Utilities.formatDate(time, TIME_ZONE, 'h:mm a');
  return `${show(start)} to ${show(end)}`;
}

function cleanLine_(value, length) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, length);
}

function isEmail_(value) {
  return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(value);
}

function escape_(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
