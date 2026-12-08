/* Connections 4 Change: guided tour.
   Runs only at ?tour=1. That address also forces demo mode with its own storage (see
   backend-demo.js), so the tour never touches the real database or a visitor's own demo data.

   Each step has two halves. data() changes the made-up records through the same backend calls
   the portal itself uses; show() opens the right screen and points at the part being explained.
   Going back, or opening a step from the address (?tour=1&step=7), clears the tour's data and
   replays data() from the start, so a step always looks the same. */
(function () {
  "use strict";
  const App = window.C4CApp;
  if (!App || !App.demo || !/[?&]tour=1\b/.test(location.search)) return;
  const B = App.backend, OPT = window.C4C_OPTIONS;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = s => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  // Wait for the page to paint. Browsers pause animation frames in background tabs, so never wait on them alone.
  const frame = () => new Promise(r => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 80); });
  const pad = n => String(n).padStart(2, "0");
  const day = n => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const byText = (sel, text) => $$(sel).find(el => el.textContent.includes(text)) || null;
  const AUTOPLAY_MS = 9000;

  /* ================= the made-up people ================= */
  const L = OPT.LICENSE_TYPES;
  const person = (email, pro, priv) => ({ email, pro: Object.assign({ license_state: "FL", website: "" }, pro),
    priv: Object.assign({ phone: "", timezone: "America/New_York", min_notice_days: 30, ins_limits: "$1M / $3M", commit_annual: true }, priv) });
  const JORDAN = person("jordan@example.invalid",
    { display_name: "Jordan Rivera, LMHC", city_state: "Melbourne, FL", license_type: L[3],
      bio: "Example profile. School-focused counselor who leads age-appropriate sessions on anxiety, coping skills and asking for help.",
      expertise: ["Anxiety & Stress", "Youth & Adolescent Mental Health", "Bullying & Social Media"],
      audiences: ["K-12 Students", "Parents & Caregivers", "Educators & School Staff"],
      event_types: ["Workshop", "Psychoeducation Session"], delivery: ["In-person", "Virtual"], availability: ["Weekday mornings", "Weekday afternoons"] },
    { license_number: "MH-EXAMPLE", years_practicing: 9, ins_carrier: "Example Mutual", ins_policy_number: "EX-204418", ins_expires: day(300) });
  const MAYA = person("maya@example.invalid",
    { display_name: "Maya Chen, LMFT", city_state: "Viera, FL", license_type: L[2],
      bio: "Example profile. Family therapist who runs parent workshops on supporting teens through stress and big transitions.",
      expertise: ["Parenting Support", "Relationships & Family", "Anxiety & Stress"], audiences: ["Parents & Caregivers", "K-12 Students"],
      event_types: ["Workshop", "Panel Discussion"], delivery: ["In-person"], availability: ["Weekday evenings", "Saturday mornings"] },
    { license_number: "MT-EXAMPLE", years_practicing: 12, ins_carrier: "Example Mutual", ins_policy_number: "EX-118207", ins_expires: day(210) });
  const SAM = person("sam@example.invalid",
    { display_name: "Sam Okafor, PsyD", city_state: "Palm Bay, FL", license_type: L[4],
      bio: "Example profile. Psychologist who trains school staff and first responders on trauma-informed practice and burnout prevention.",
      expertise: ["Trauma & PTSD", "Burnout & Workplace Stress", "Crisis Response"], audiences: ["Educators & School Staff", "First Responders"],
      event_types: ["Staff Training"], delivery: ["Virtual"], availability: ["Weekday afternoons"] },
    { license_number: "PY-EXAMPLE", years_practicing: 15, ins_carrier: "Sample Assurance", ins_policy_number: "SA-77120", ins_expires: day(40) });
  const ALEX = { email: "alex@example.invalid", org: { name: "Example Middle School", org_type: "School (K-12)", lead_name: "Alex Morgan",
    lead_email: "alex@example.invalid", cc_emails: ["principal@example.invalid", "counselor@example.invalid"], prior_contact: false } };
  const REQUEST = () => ({ requested_professional_id: null, event_type: "Workshop", topics: ["Anxiety & Stress", "Bullying & Social Media"],
    audiences: ["K-12 Students"], age_range: "Grades 6 to 8", attendees_expected: 120, delivery: "In-person", location: "School auditorium",
    duration_min: 60, timezone: "America/New_York", window_start: day(45), window_end: day(90),
    description: "Example request. A session for our middle schoolers on handling stress and social media pressure, ahead of spring testing.",
    support_level: "$150 – $350 (Advocate)" });
  const SESSION_DAYS_OUT = 52;

  async function addPresenter(p) {
    await B.signUp({ email: p.email, role: "professional", full_name: p.pro.display_name });
    await B.saveProfessional(p.pro, p.priv);
    const id = B.user().id;
    await B.signOut();
    return id;
  }
  async function approve(id) { await B.admin.setInsuranceVerified(id, true); await B.admin.setProfessionalStatus(id, "approved"); }
  const signInAs = async email => { await B.signOut(); await B.signIn({ email }); };
  const signInAdmin = async () => { await B.signOut(); await B.demo.tourAdmin(); };

  /* ================= filling forms on screen (for show only; data() does the real save) ================= */
  const set = (id, v) => { const el = $("#" + id); if (el) el.value = v ?? ""; };
  const tick = (id, on = true) => { const el = $("#" + id); if (el) el.checked = on; };
  function fillPresenterForm(p) {
    set("proEmail", p.email); set("proName", p.pro.display_name); set("proCity", p.pro.city_state); set("proLicenseType", p.pro.license_type);
    set("proLicenseState", p.pro.license_state); set("proLicenseNum", p.priv.license_number); set("proYears", p.priv.years_practicing);
    set("proTimezone", p.priv.timezone); set("proNotice", p.priv.min_notice_days); set("proBio", p.pro.bio);
    set("proInsCarrier", p.priv.ins_carrier); set("proInsPolicy", p.priv.ins_policy_number); set("proInsLimits", p.priv.ins_limits); set("proInsExpires", p.priv.ins_expires);
    App.setChips("proExpertise", p.pro.expertise); App.setChips("proAudiences", p.pro.audiences); App.setChips("proEventTypes", p.pro.event_types);
    App.setChips("proDelivery", p.pro.delivery); App.setChips("proAvailability", p.pro.availability);
    ["proConsentLicensed", "proConsentIndependent", "proConsentPrivacy", "proCommit"].forEach(id => tick(id));
  }
  function fillOrgForm(o) {
    set("orgName", o.org.name); set("orgType", o.org.org_type); set("orgLeadName", o.org.lead_name); set("orgEmail", o.email);
    set("orgCc", o.org.cc_emails.join(", ")); set("orgPrior", "no"); tick("orgConsent");
  }
  function fillRequestForm(r) {
    set("reqEventType", r.event_type); set("reqDuration", String(r.duration_min)); set("reqDelivery", r.delivery); set("reqTimezone", r.timezone);
    set("reqWindowStart", r.window_start); set("reqWindowEnd", r.window_end); set("reqAttendees", r.attendees_expected); set("reqAges", r.age_range);
    set("reqLocation", r.location); set("reqDesc", r.description);
    App.setChips("reqAudiences", r.audiences); App.setChips("reqTopics", r.topics);
    const card = $$("#supportCards .radio-card")[1];
    if (card && card.getAttribute("aria-pressed") !== "true") card.click();
  }

  /* ================= moving around ================= */
  async function nav(view) {
    if (location.hash !== "#" + view) {
      await new Promise(res => { window.addEventListener("hashchange", res, { once: true }); location.hash = view; });
    }
    await App.refresh();
    await frame();
  }
  const adminTab = async name => { await nav("admin"); App.selectAdminTab(name); await frame(); };

  /* ================= the steps ================= */
  const WHO = { all: ["Public site", "who-all"], pro: ["Presenter's screen", "who-pro"], org: ["School's screen", "who-org"], admin: ["C4C admin's screen", "who-admin"] };
  const STEPS = [
    { chapter: "Welcome", who: "all", title: "One request, start to finish",
      body: "Connections 4 Change connects licensed mental health professionals with schools and organizations that need a speaker. This tour follows one request the whole way through. Everyone on screen is made up, and nothing is sent anywhere.",
      data: async c => {
        c.maya = await addPresenter(MAYA); c.sam = await addPresenter(SAM);
        await signInAdmin(); await approve(c.maya); await approve(c.sam); await B.signOut();
      },
      show: async () => { await nav("home"); }, target: () => $("#home .hero h1") },

    { chapter: "Joining", who: "pro", title: "A professional signs up",
      body: "Jordan, a licensed counselor, fills in one form. It takes about five minutes: name, license, topics, audiences, session types and general availability. Every field is marked Public or Private, so there are no surprises about what schools will see.",
      show: async () => { await nav("presenters"); fillPresenterForm(JORDAN); }, target: () => $("#proExpertise").closest(".field") },

    { chapter: "Joining", who: "pro", title: "Insurance and acknowledgments",
      body: "Liability insurance is required and stays private. Before submitting, Jordan confirms that presenters are independent: C4C verifies licenses and insurance, but does not employ, supervise or insure them.",
      show: async () => { await nav("presenters"); fillPresenterForm(JORDAN); }, target: () => $("#proInsCarrier").closest("fieldset") },

    { chapter: "Joining", who: "pro", title: "Submitted, and waiting for C4C", email: "application_received",
      body: "Jordan's account is created and the profile goes to C4C for review. It is not public yet. Jordan gets a confirmation email, and the C4C admins get an alert that someone is waiting.",
      data: async c => {
        await B.signUp({ email: JORDAN.email, role: "professional", full_name: JORDAN.pro.display_name });
        await B.saveProfessional(JORDAN.pro, JORDAN.priv); c.jordan = B.user().id;
      },
      show: async () => { await nav("account"); }, target: () => $("#accountBody .status-banner") },

    { chapter: "Verifying", who: "admin", title: "C4C checks the license and insurance",
      body: "Board members sign in as admins. The review list shows the private details: license number, insurer, limits and expiry date. Someone at C4C checks the license with the state, marks the insurance verified, and approves.",
      data: async () => { await signInAdmin(); },
      show: async () => { await adminTab("presenters"); }, target: () => byText("#adminProBody tr", "Jordan Rivera") },

    { chapter: "Verifying", who: "all", title: "Live in the directory", email: "profile_approved",
      body: "Once approved, Jordan appears in the public directory with a Verified mark, and gets an email saying so. Schools can search by topic, audience and format. License numbers and insurance details never appear here.",
      data: async c => { await approve(c.jordan); await B.signOut(); },
      show: async () => { await nav("directory"); }, target: () => byText("#directoryGrid .profile-card", "Jordan Rivera") },

    { chapter: "Requesting", who: "org", title: "A school creates an account",
      body: "A school signs up with one lead contact and can list others to keep in the loop. Those people are copied on every email about the school's requests. A school that has never worked with C4C is automatically offered a 30 minute intro call.",
      show: async () => { await nav("organizations"); fillOrgForm(ALEX); }, target: () => $("#orgForm") },

    { chapter: "Requesting", who: "org", title: "The school says what it needs", email: "intro_call_offer",
      body: "The request asks for the topic, audience, group size and a date window, not a fixed day, because presenters usually rearrange clients for a confirmed event. A school can also pick a specific presenter straight from the directory.",
      data: async () => {
        await B.signUp({ email: ALEX.email, role: "organization", full_name: ALEX.org.lead_name });
        await B.saveOrganization(ALEX.org);
      },
      show: async () => { App.state.target = null; await nav("request"); fillRequestForm(REQUEST()); }, target: () => $("#reqAudiences").closest(".field") },

    { chapter: "Requesting", who: "org", title: "Received, with a tracking number", email: "request_received",
      body: "The request gets a tracking number and appears in the school's account with its status and a timeline. Anyone copied on it can check progress using the tracking number and their email, without signing in.",
      data: async c => { const r = await B.createRequest(REQUEST()); c.req = r.id; },
      show: async () => { await nav("account"); }, target: () => $("#accountBody .req-card") },

    { chapter: "Matching", who: "admin", title: "C4C suggests the best fits",
      body: "C4C is alerted to the new request. The portal ranks live presenters by topic, audience, session type and how much notice they need. An admin looks over the list and invites the best fits with one click.",
      data: async () => { await signInAdmin(); },
      show: async c => {
        await adminTab("requests");
        App.state.suggestions[c.req] = await B.admin.suggest(c.req); App.renderAdmin(); await frame();
      }, target: () => $("#adminReqList .req-box.action") },

    { chapter: "Matching", who: "pro", title: "Presenters are invited", email: "presenter_invited",
      body: "Each invited presenter gets an email, and the request appears in their account. Saying \"I'm interested\" books nothing yet. It only tells the school that this presenter is available and willing.",
      data: async c => { await B.admin.invite(c.req, [c.jordan, c.maya]); await signInAs(JORDAN.email); },
      show: async () => { await nav("account"); }, target: () => $("#accountBody .request-list .req-box.action") },

    { chapter: "Matching", who: "org", title: "The school chooses", email: "presenter_interested",
      body: "Jordan and Maya both said yes. The school sees who is interested, can open each profile, and chooses. C4C makes the introductions; the school makes the decision.",
      data: async c => {
        await B.respond(c.req, true);
        await signInAs(MAYA.email); await B.respond(c.req, true);
        await signInAs(ALEX.email);
      },
      show: async () => { await nav("account"); }, target: () => $("#accountBody .request-list .req-box.action") },

    { chapter: "Connecting", who: "org", title: "Connected", email: "connected_organization",
      body: "The school chose Jordan. Both sides are introduced by email with each other's contact details, and C4C is told. They settle the exact day between themselves, then either one records it here.",
      data: async c => { await B.choosePresenter(c.req, c.jordan); },
      show: async () => {
        await nav("account");
        const f = $('#accountBody form[data-form="schedule"]');
        if (f) { f.elements.date.value = day(SESSION_DAYS_OUT); f.elements.time.value = "13:30"; }
      }, target: () => $("#accountBody .request-list .req-box.action") },

    { chapter: "Connecting", who: "org", title: "The date is set", email: "event_confirmed",
      body: "Once the date is recorded, the request shows as confirmed and both sides get calendar links for Google, Apple and Outlook. If plans change, either side can move the date and everyone is told.",
      data: async c => {
        const d = new Date(Date.now() + SESSION_DAYS_OUT * 86400000);
        const starts = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 18, 30)).toISOString();
        c.event = await B.scheduleEvent(c.req, starts, 60, "School auditorium");
      },
      show: async () => { await nav("account"); }, target: () => { const h = byText("#accountBody .req-box h4", "On the calendar"); return h && h.closest(".req-box"); } },

    { chapter: "Afterwards", who: "pro", title: "After the session",
      body: "The day after, Jordan records how many people came and the time given, including preparation. That is all C4C asks, and it is what feeds the impact numbers: people reached, sessions held and volunteer hours.",
      data: async c => { await B.demo.shiftEvent(c.req, -(SESSION_DAYS_OUT + 1)); await signInAs(JORDAN.email); },
      show: async () => { await nav("account"); }, target: () => { const f = $('#accountBody form[data-form="outcome"]'); return f && f.closest(".req-box"); } },

    { chapter: "Afterwards", who: "admin", title: "Completed and counted",
      body: "The request closes as completed. The admin dashboard keeps running totals and the full history of every request, and each list can be exported as a spreadsheet for reports and grant applications.",
      data: async c => { await B.recordOutcome(c.event, 118, 3.5); await signInAdmin(); },
      show: async () => { await adminTab("requests"); }, target: () => $("#kpis") },

    { chapter: "Monthly check-in", who: "admin", title: "\"Anything changed?\"", email: "profile_checkin",
      body: "On the 1st of each month, every live presenter gets one short email asking whether their profile is still current. Admins can also send it on demand. This tab shows who was asked, who replied, and whose insurance is about to run out.",
      data: async () => { await B.admin.queueCheckins(); },
      show: async () => { await adminTab("checkins"); }, target: () => $('[data-admin-panel="checkins"] .table-wrap') },

    { chapter: "Monthly check-in", who: "pro", title: "One click to answer",
      body: "A presenter answers with one click, either on the button in the email or here in their account. If something changed, they update their profile instead. No reply simply means nothing changed, so nobody is chased.",
      data: async () => { await signInAs(JORDAN.email); },
      show: async () => { await nav("account"); }, target: () => $("#checkinCard") },

    { chapter: "Monthly check-in", who: "admin", title: "C4C sees the replies",
      body: "Jordan confirmed from the account page and Maya used the button in her email. Sam has not replied, which is treated as no change, but his insurance is flagged because it ends soon. That is the one thing worth a follow-up.",
      data: async () => {
        await B.confirmMyProfile();
        const m = await B.demo.lastEmail("profile_checkin", MAYA.email);
        if (m) await B.confirmCheckin(m.payload.checkin_token);
        await signInAdmin();
      },
      show: async () => { await adminTab("checkins"); }, target: () => $('[data-admin-panel="checkins"] .table-wrap') },

    { chapter: "Staying informed", who: "admin", title: "Every email is branded and logged", email: "connected_presenter",
      body: "Every message the portal sends is written to a log that admins can read: what it was, who it went to and when. All of them use the same C4C layout. Use \"See the email\" on any step of this tour to look at one.",
      show: async () => { await adminTab("emails"); }, target: () => $('[data-admin-panel="emails"] .table-wrap') },

    { chapter: "That's the loop", who: "all", title: "Now try it yourself", last: true,
      body: "Sign up, verify, request, match, connect, record, check in. <a href=\"./\">Explore the demo freely</a> with your own made-up accounts, or go back through any step with the Back button.",
      data: async () => { await B.signOut(); },
      show: async () => { await nav("home"); }, target: () => null }
  ];

  /* ================= the panel ================= */
  document.documentElement.classList.add("tour-on");
  const ring = document.createElement("div"); ring.className = "tour-ring"; ring.hidden = true;
  const panel = document.createElement("aside"); panel.className = "tour-panel"; panel.setAttribute("aria-label", "Guided tour");
  const modal = document.createElement("div"); modal.className = "tour-modal"; modal.hidden = true;
  modal.innerHTML = `<div class="tour-modal-box" role="dialog" aria-modal="true" aria-label="Email preview">
    <div class="tour-modal-head"><div><b id="tourMailSubject"></b><span id="tourMailTo"></span></div><button type="button" class="btn btn-outline btn-sm" data-tour="close-email">Close</button></div>
    <iframe title="Email preview" sandbox=""></iframe></div>`;
  document.body.append(ring, panel, modal);
  const banner = $("#demoBanner");
  if (banner) banner.innerHTML = "<strong>Guided tour.</strong> Everything on screen is made-up sample data. Nothing is saved to the C4C database and nothing is sent.";

  let cur = -1, ctx = {}, busy = false, playing = false, timer = null;

  function draw() {
    const s = STEPS[cur], [whoLabel, whoClass] = WHO[s.who];
    panel.innerHTML = `<div class="tour-progress${playing ? " run" : ""}"><i style="animation-duration:${AUTOPLAY_MS}ms"></i></div>
      <div class="tour-head"><span class="tour-who ${whoClass}">${esc(whoLabel)}</span>
        <span class="tour-count">${esc(s.chapter)} · step ${cur + 1} of ${STEPS.length}</span>
        <a class="tour-x" href="./" aria-label="Leave the tour" title="Leave the tour">&times;</a></div>
      <h3>${esc(s.title)}</h3>
      <p aria-live="polite">${s.body}</p>
      <div class="tour-actions">
        <button type="button" class="btn btn-outline btn-sm" data-tour="back" ${cur === 0 ? "disabled" : ""}>Back</button>
        ${s.email ? '<button type="button" class="btn btn-outline btn-sm" data-tour="email">See the email</button>' : ""}
        <span class="tour-spacer"></span>
        ${s.last ? "" : `<button type="button" class="btn btn-outline btn-sm" data-tour="play">${playing ? "Pause" : "Play"}</button>`}
        <button type="button" class="btn btn-primary btn-sm" data-tour="next">${s.last ? "Start again" : "Next"}</button>
      </div>`;
  }
  const targetEl = () => { try { return STEPS[cur].target(); } catch (e) { return null; } };
  function place() {
    const el = cur >= 0 && targetEl();
    if (!el) { ring.hidden = true; return; }
    const r = el.getBoundingClientRect(), p = 8, left = Math.max(4, r.left + window.scrollX - p);
    ring.hidden = false;
    Object.assign(ring.style, { top: (r.top + window.scrollY - p) + "px", left: left + "px",
      width: Math.min(r.width + 2 * p, document.documentElement.clientWidth - left - 4) + "px", height: (r.height + 2 * p) + "px" });
  }
  function focus() {
    const el = targetEl();
    if (!el) { window.scrollTo(0, 0); return; }
    const r = el.getBoundingClientRect(), head = ($(".nav") || {}).offsetHeight || 0;
    const room = window.innerHeight - head - panel.offsetHeight - 24, top = r.top + window.scrollY;
    window.scrollTo(0, Math.max(0, top - head - (r.height < room ? (room - r.height) / 2 : 14)));
  }
  function settle() { focus(); place(); }

  async function restage(n) {
    await B.demo.reset(); ctx = {}; App.state.suggestions = {};
    for (let i = 0; i <= n; i++) if (STEPS[i].data) await STEPS[i].data(ctx);
  }
  async function goto(n, replay) {
    if (busy) return;
    n = Math.min(STEPS.length - 1, Math.max(0, n));
    busy = true; clearTimeout(timer); panel.classList.add("busy");
    try {
      try {
        if (!replay && n === cur + 1) { if (STEPS[n].data) await STEPS[n].data(ctx); }
        else await restage(n);
      } catch (e) { console.error(e); await restage(n); }      // someone clicked around mid-tour: rebuild the scene
      cur = n;
      await STEPS[n].show(ctx);
      history.replaceState(null, "", `${location.pathname}?tour=1&step=${n + 1}${location.hash}`);
    } catch (e) { console.error(e); App.toast("The tour hit a snag on this step. Try Next or Back.", "error"); }
    finally { busy = false; panel.classList.remove("busy"); }
    draw(); settle();
    setTimeout(settle, 250); setTimeout(place, 900);            // fonts and images can shift the page after the first paint
    if (playing) { if (STEPS[cur].last) { playing = false; draw(); } else timer = setTimeout(() => goto(cur + 1), AUTOPLAY_MS); }
  }

  async function showEmail() {
    const s = STEPS[cur], m = await B.demo.lastEmail(s.email);
    if (!m) return App.toast("That email has not been written yet at this point in the tour.", "error");
    const { subject, html } = await App.emailHtml(m.template, m.payload);
    $("#tourMailSubject").textContent = subject;
    $("#tourMailTo").textContent = "To: " + m.to_emails.join(", ") + (m.cc_emails.length ? "  ·  Copied: " + m.cc_emails.join(", ") : "");
    $("iframe", modal).srcdoc = html;
    modal.hidden = false;
    if (playing) togglePlay();
  }
  function togglePlay() {
    playing = !playing; clearTimeout(timer);
    if (playing) timer = setTimeout(() => goto(cur + 1), AUTOPLAY_MS);
    draw();
  }

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-tour]");
    if (!b) { if (e.target === modal) modal.hidden = true; return; }
    const act = b.dataset.tour;
    if (act === "next") goto(STEPS[cur].last ? 0 : cur + 1, STEPS[cur].last);
    else if (act === "back") goto(cur - 1);
    else if (act === "play") togglePlay();
    else if (act === "email") showEmail().catch(err => { console.error(err); App.toast("Could not open that email.", "error"); });
    else if (act === "close-email") modal.hidden = true;
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !modal.hidden) { modal.hidden = true; return; }
    if (!modal.hidden || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || ""))) return;
    if (e.key === "ArrowRight" && !STEPS[cur].last) goto(cur + 1);
    if (e.key === "ArrowLeft") goto(cur - 1);
  });
  window.addEventListener("resize", place);

  /* ================= start ================= */
  const startAt = Math.max(1, parseInt((/[?&]step=(\d+)/.exec(location.search) || [])[1] || "1", 10)) - 1;
  playing = /[?&]play=1\b/.test(location.search);
  (App.ready || Promise.resolve()).then(() => goto(startAt, true));
})();
