// Demo dataset: an industrial automation supplier with field reps in Pune, Bengaluru and Chennai.
// Shapes mirror the Meerkats context layer: contacts carry funnel/vertical fields, every change is an
// event {event_type, event_category, source, occurred_at, metadata}, approvals are staged actions.
// All names are fictional sample data.

const DAY = 864e5;
export const at = (days, h = 10, m = 0) => {
  const d = new Date(Date.now() + days * DAY);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
export const dateOnly = (days) => at(days, 12).slice(0, 10);

export function seed() {
  const users = [
    { id: "u_priya", name: "Priya Nair", role: "rep", region: "Bengaluru", initials: "PN" },
    { id: "u_aarav", name: "Aarav Mehta", role: "rep", region: "Pune", initials: "AM" },
    { id: "u_karthik", name: "Karthik Raman", role: "rep", region: "Chennai", initials: "KR" },
    { id: "u_rohan", name: "Rohan Iyer", role: "manager", region: "South & West", initials: "RI" },
  ];

  const products = [
    { sku: "PLC-X200", name: "X200 PLC controller", price: 185000, category: "Controls" },
    { sku: "VFD-55", name: "55 kW variable frequency drive", price: 240000, category: "Drives" },
    { sku: "HMI-15", name: "15-inch HMI panel", price: 92000, category: "Controls" },
    { sku: "CNV-MOD", name: "Modular conveyor (per 10 m)", price: 410000, category: "Lines" },
    { sku: "PAL-R6", name: "R6 palletizing robot cell", price: 2850000, category: "Lines" },
    { sku: "VIS-QC", name: "Vision QC station", price: 760000, category: "Quality" },
    { sku: "SVC-AMC", name: "Annual maintenance contract", price: 320000, category: "Service" },
    { sku: "RETRO-K", name: "Retrofit kit (legacy line)", price: 1150000, category: "Service" },
  ];

  const accounts = [
    { id: "a_deccan", name: "Deccan Polymers", industry: "Plastics", tier: "A", ownerId: "u_aarav", classification: "customer",
      sites: [{ id: "s_deccan_chakan", name: "Chakan plant", city: "Pune", lat: 18.76, lng: 73.86 }],
      assets: [{ model: "Legacy extrusion line L2", installed: "2012", condition: "Frequent drive trips", plan: "Budget for upgrade in FY27" }] },
    { id: "a_kaveri", name: "Kaveri Foods", industry: "Food & beverage", tier: "A", ownerId: "u_priya", classification: "prospect",
      sites: [{ id: "s_kaveri_hoskote", name: "Hoskote plant", city: "Bengaluru", lat: 13.07, lng: 77.8 }, { id: "s_kaveri_mysuru", name: "Mysuru unit", city: "Mysuru", lat: 12.3, lng: 76.65 }],
      assets: [] },
    { id: "a_sahyadri", name: "Sahyadri Auto Components", industry: "Automotive", tier: "A", ownerId: "u_aarav", classification: "customer",
      sites: [{ id: "s_sahyadri_bhosari", name: "Bhosari works", city: "Pune", lat: 18.63, lng: 73.85 }],
      assets: [{ model: "Press line PL-4", installed: "2016", condition: "Stable", plan: "Adding vision QC" }] },
    { id: "a_bharat", name: "Bharat Pharma Packaging", industry: "Pharma packaging", tier: "B", ownerId: "u_priya", classification: "prospect",
      sites: [{ id: "s_bharat_bommasandra", name: "Bommasandra unit", city: "Bengaluru", lat: 12.81, lng: 77.69 }], assets: [] },
    { id: "a_coastal", name: "Coastal Beverages", industry: "Beverages", tier: "B", ownerId: "u_karthik", classification: "prospect",
      sites: [{ id: "s_coastal_sriperumbudur", name: "Sriperumbudur bottling", city: "Chennai", lat: 12.97, lng: 79.95 }], assets: [] },
    { id: "a_vindhya", name: "Vindhya Steel Works", industry: "Metals", tier: "B", ownerId: "u_karthik", classification: "customer",
      sites: [{ id: "s_vindhya_ennore", name: "Ennore mill", city: "Chennai", lat: 13.21, lng: 80.32 }],
      assets: [{ model: "Cooling bed drives", installed: "2010", condition: "Spares obsolete", plan: "Replace in 2027" }] },
    { id: "a_nilgiri", name: "Nilgiri Tea Processors", industry: "Food & beverage", tier: "C", ownerId: "u_priya", classification: "prospect",
      sites: [{ id: "s_nilgiri_whitefield", name: "Whitefield packing", city: "Bengaluru", lat: 12.97, lng: 77.75 }], assets: [] },
    { id: "a_shakti", name: "Shakti Textiles", industry: "Textiles", tier: "C", ownerId: "u_aarav", classification: "prospect",
      sites: [{ id: "s_shakti_hinjewadi", name: "Hinjewadi mill", city: "Pune", lat: 18.59, lng: 73.74 }], assets: [] },
  ];

  const contacts = [
    { id: "c1", accountId: "a_kaveri", name: "Meera Krishnan", title: "Plant Head, Hoskote", phone: "+91 98450 11201", email: "meera@kaverifoods.example" },
    { id: "c2", accountId: "a_kaveri", name: "Suresh Babu", title: "Maintenance Manager", phone: "+91 98450 11202", email: "suresh@kaverifoods.example" },
    { id: "c3", accountId: "a_kaveri", name: "Anita Rao", title: "CFO", phone: "+91 98450 11203", email: "anita@kaverifoods.example" },
    { id: "c4", accountId: "a_kaveri", name: "Vikram Shetty", title: "Purchase Manager", phone: "+91 98450 11204", email: "vikram@kaverifoods.example" },
    { id: "c5", accountId: "a_deccan", name: "Nitin Kulkarni", title: "Production Head", phone: "+91 98220 33101", email: "nitin@deccanpoly.example" },
    { id: "c6", accountId: "a_deccan", name: "Sneha Joshi", title: "Electrical Engineer", phone: "+91 98220 33102", email: "sneha@deccanpoly.example" },
    { id: "c7", accountId: "a_sahyadri", name: "Rahul Patil", title: "Quality Head", phone: "+91 98220 44101", email: "rahul@sahyadri.example" },
    { id: "c8", accountId: "a_sahyadri", name: "Deepa Gokhale", title: "Director, Operations", phone: "+91 98220 44102", email: "deepa@sahyadri.example" },
    { id: "c9", accountId: "a_bharat", name: "Farhan Qureshi", title: "Engineering Manager", phone: "+91 99000 55101", email: "farhan@bharatpharma.example" },
    { id: "c10", accountId: "a_coastal", name: "Lakshmi Narayanan", title: "Plant Manager", phone: "+91 94440 66101", email: "lakshmi@coastalbev.example" },
    { id: "c11", accountId: "a_coastal", name: "Joseph Fernandes", title: "Head of Projects", phone: "+91 94440 66102", email: "joseph@coastalbev.example" },
    { id: "c12", accountId: "a_vindhya", name: "Arjun Reddy", title: "Maintenance Head", phone: "+91 94440 77101", email: "arjun@vindhya.example" },
    { id: "c13", accountId: "a_nilgiri", name: "Kavya Menon", title: "Operations Lead", phone: "+91 99000 88101", email: "kavya@nilgiritea.example" },
    { id: "c14", accountId: "a_shakti", name: "Manoj Deshpande", title: "Owner", phone: "+91 98220 99101", email: "manoj@shaktitex.example" },
  ];

  const line = (sku, qty, discount = 0) => {
    const p = products.find((x) => x.sku === sku);
    return { sku, name: p.name, qty, price: p.price, discount };
  };

  const deals = [
    { id: "d_kaveri_pal", name: "Kaveri Foods: end-of-line palletizing", accountId: "a_kaveri", siteId: "s_kaveri_hoskote", ownerId: "u_priya",
      stage: "proposal", stageEnteredAt: at(-9), closeDate: dateOnly(24), competitor: "Rockwell partner (Ace Systems)",
      lines: [line("PAL-R6", 1), line("CNV-MOD", 2), line("SVC-AMC", 1)],
      stakeholders: [
        { contactId: "c1", role: "champion", influence: "high", sentiment: "positive", met: true, lastTouch: at(-1) },
        { contactId: "c2", role: "technical_evaluator", influence: "medium", sentiment: "positive", met: true, lastTouch: at(-1) },
        { contactId: "c3", role: "economic_buyer", influence: "high", sentiment: "unknown", met: false, lastTouch: null },
        { contactId: "c4", role: "procurement", influence: "medium", sentiment: "neutral", met: true, lastTouch: at(-12) },
      ],
      specs: [
        { param: "Throughput", value: "22 cartons per minute", by: "Suresh Babu", at: at(-30) },
        { param: "Pallet pattern", value: "Euro 1200x800, 7 layers", by: "Suresh Babu", at: at(-30) },
        { param: "Floor space", value: "Max 6 m x 5 m", by: "Meera Krishnan", at: at(-28) },
      ],
      trials: [{ item: "Robot cell demo at Hosur showroom", criteria: "22 cpm for 2 hours, zero drops", status: "passed", result: "24 cpm, no drops", at: at(-15) }],
      plan: [
        { id: "m1", title: "Technical sign-off", owner: "them", due: dateOnly(-5), done: true },
        { id: "m2", title: "Commercial proposal review with CFO", owner: "both", due: dateOnly(3), done: false },
        { id: "m3", title: "Board capex approval", owner: "them", due: dateOnly(14), done: false },
        { id: "m4", title: "PO issued", owner: "them", due: dateOnly(24), done: false },
      ],
      quotes: [{ id: "q1", version: 2, discount: 6, status: "sent", sentAt: at(-6), expiresAt: dateOnly(9) }],
      commitments: [{ id: "k1", text: "Share ROI sheet with labour savings for CFO", due: dateOnly(1), done: false, by: "us" }],
      memory: [
        { text: "Night shift short of 4 loaders; labour cost is the main driver", source: "Visit notes, 3 weeks ago" },
        { text: "Board meets on the second Tuesday of the month for capex", source: "Call with Meera" },
      ], order: null, aiRead: null },

    { id: "d_deccan_retro", name: "Deccan Polymers: L2 drive retrofit", accountId: "a_deccan", siteId: "s_deccan_chakan", ownerId: "u_aarav",
      stage: "trial", stageEnteredAt: at(-12), closeDate: dateOnly(40), competitor: "Incumbent: Siemens drives (service partner)",
      lines: [line("RETRO-K", 1), line("VFD-55", 3)],
      stakeholders: [
        { contactId: "c5", role: "decision_maker", influence: "high", sentiment: "positive", met: true, lastTouch: at(-4) },
        { contactId: "c6", role: "technical_evaluator", influence: "medium", sentiment: "neutral", met: true, lastTouch: at(-4) },
      ],
      specs: [{ param: "Motor rating", value: "3 x 55 kW, 415 V", by: "Sneha Joshi", at: at(-20) }],
      trials: [{ item: "One drive swapped on L2 for 14 days", criteria: "No trips across two full production runs", status: "running", result: "", at: at(-6) }],
      plan: [], quotes: [], commitments: [{ id: "k2", text: "Send trip log template to Sneha", due: dateOnly(-2), done: false, by: "us" }],
      memory: [{ text: "Drive trips cost ~6 hours of downtime a month", source: "Visit notes" }], order: null, aiRead: null },

    { id: "d_sahyadri_vis", name: "Sahyadri: vision QC on press line", accountId: "a_sahyadri", siteId: "s_sahyadri_bhosari", ownerId: "u_aarav",
      stage: "negotiation", stageEnteredAt: at(-5), closeDate: dateOnly(10), competitor: "Cognex reseller",
      lines: [line("VIS-QC", 2), line("SVC-AMC", 1)],
      stakeholders: [
        { contactId: "c7", role: "champion", influence: "high", sentiment: "positive", met: true, lastTouch: at(-2) },
        { contactId: "c8", role: "economic_buyer", influence: "high", sentiment: "positive", met: true, lastTouch: at(-5) },
      ],
      specs: [{ param: "Defect class", value: "Burrs > 0.3 mm, missing holes", by: "Rahul Patil", at: at(-40) }],
      trials: [{ item: "Vision station on PL-4 for 1 week", criteria: "Catch 99% of seeded defects", status: "passed", result: "99.4% caught", at: at(-20) }],
      plan: [
        { id: "m5", title: "Final price agreed", owner: "both", due: dateOnly(4), done: false },
        { id: "m6", title: "PO issued", owner: "them", due: dateOnly(10), done: false },
      ],
      quotes: [{ id: "q2", version: 3, discount: 12, status: "pending_approval", sentAt: null, expiresAt: dateOnly(20) }],
      commitments: [], memory: [{ text: "Deepa wants installation before the March model changeover", source: "Negotiation call" }], order: null, aiRead: null },

    { id: "d_bharat_line", name: "Bharat Pharma: blister line controls", accountId: "a_bharat", siteId: "s_bharat_bommasandra", ownerId: "u_priya",
      stage: "spec", stageEnteredAt: at(-18), closeDate: dateOnly(60), competitor: null,
      lines: [line("PLC-X200", 2), line("HMI-15", 2)],
      stakeholders: [{ contactId: "c9", role: "technical_evaluator", influence: "medium", sentiment: "positive", met: true, lastTouch: at(-19) }],
      specs: [], trials: [], plan: [], quotes: [], commitments: [], memory: [], order: null, aiRead: null },

    { id: "d_coastal_conv", name: "Coastal Beverages: bottling conveyors", accountId: "a_coastal", siteId: "s_coastal_sriperumbudur", ownerId: "u_karthik",
      stage: "survey", stageEnteredAt: at(-3), closeDate: dateOnly(75), competitor: null,
      lines: [line("CNV-MOD", 4)],
      stakeholders: [
        { contactId: "c10", role: "champion", influence: "medium", sentiment: "positive", met: true, lastTouch: at(-3) },
        { contactId: "c11", role: "decision_maker", influence: "high", sentiment: "unknown", met: false, lastTouch: null },
      ],
      specs: [], trials: [], plan: [], quotes: [], commitments: [], memory: [], order: null, aiRead: null },

    { id: "d_vindhya_amc", name: "Vindhya Steel: cooling bed drives", accountId: "a_vindhya", siteId: "s_vindhya_ennore", ownerId: "u_karthik",
      stage: "discovery", stageEnteredAt: at(-7), closeDate: dateOnly(120), competitor: null,
      lines: [line("VFD-55", 6), line("SVC-AMC", 1)],
      stakeholders: [{ contactId: "c12", role: "champion", influence: "medium", sentiment: "positive", met: true, lastTouch: at(-7) }],
      specs: [], trials: [], plan: [], quotes: [], commitments: [], memory: [], order: null, aiRead: null },

    { id: "d_nilgiri_pack", name: "Nilgiri Tea: packing line HMI upgrade", accountId: "a_nilgiri", siteId: "s_nilgiri_whitefield", ownerId: "u_priya",
      stage: "discovery", stageEnteredAt: at(-25), closeDate: dateOnly(50), competitor: null,
      lines: [line("HMI-15", 3)], stakeholders: [{ contactId: "c13", role: "end_user", influence: "low", sentiment: "neutral", met: true, lastTouch: at(-25) }],
      specs: [], trials: [], plan: [], quotes: [], commitments: [], memory: [], order: null, aiRead: null },

    { id: "d_shakti_amc", name: "Shakti Textiles: maintenance contract", accountId: "a_shakti", siteId: "s_shakti_hinjewadi", ownerId: "u_aarav",
      stage: "won", stageEnteredAt: at(-10), closeDate: dateOnly(-10), competitor: null,
      lines: [line("SVC-AMC", 1)], stakeholders: [{ contactId: "c14", role: "economic_buyer", influence: "high", sentiment: "positive", met: true, lastTouch: at(-10) }],
      specs: [], trials: [], plan: [], quotes: [{ id: "q3", version: 1, discount: 0, status: "accepted", sentAt: at(-20), expiresAt: dateOnly(-5) }],
      commitments: [], memory: [], order: { po: "PO-ST-2291", status: "Invoiced", at: at(-10) }, aiRead: null },

    { id: "d_kaveri_mysuru", name: "Kaveri Foods: Mysuru vision QC", accountId: "a_kaveri", siteId: "s_kaveri_mysuru", ownerId: "u_priya",
      stage: "survey", stageEnteredAt: at(-4), closeDate: dateOnly(90), competitor: null,
      lines: [line("VIS-QC", 1)], stakeholders: [{ contactId: "c1", role: "champion", influence: "high", sentiment: "positive", met: true, lastTouch: at(-1) }],
      specs: [], trials: [], plan: [], quotes: [], commitments: [], memory: [], order: null, aiRead: null },
  ];

  const visits = [
    { id: "v1", accountId: "a_kaveri", siteId: "s_kaveri_hoskote", dealId: "d_kaveri_pal", ownerId: "u_priya", start: at(0, 10, 0), purpose: "Walk the CFO through the ROI case", status: "planned" },
    { id: "v2", accountId: "a_bharat", siteId: "s_bharat_bommasandra", dealId: "d_bharat_line", ownerId: "u_priya", start: at(0, 13, 30), purpose: "Capture blister line specs", status: "planned" },
    { id: "v3", accountId: "a_nilgiri", siteId: "s_nilgiri_whitefield", dealId: "d_nilgiri_pack", ownerId: "u_priya", start: at(0, 16, 0), purpose: "Re-engage after 3 weeks quiet", status: "planned" },
    { id: "v4", accountId: "a_deccan", siteId: "s_deccan_chakan", dealId: "d_deccan_retro", ownerId: "u_aarav", start: at(0, 11, 0), purpose: "Check trial drive logs", status: "planned" },
    { id: "v5", accountId: "a_sahyadri", siteId: "s_sahyadri_bhosari", dealId: "d_sahyadri_vis", ownerId: "u_aarav", start: at(1, 15, 0), purpose: "Close commercials with Deepa", status: "planned" },
    { id: "v6", accountId: "a_coastal", siteId: "s_coastal_sriperumbudur", dealId: "d_coastal_conv", ownerId: "u_karthik", start: at(0, 10, 30), purpose: "Site survey of line 3", status: "planned" },
    { id: "v7", accountId: "a_kaveri", siteId: "s_kaveri_hoskote", dealId: "d_kaveri_pal", ownerId: "u_priya", start: at(-1, 11, 0), purpose: "Technical review with maintenance", status: "done",
      checkInAt: at(-1, 11, 4), checkOutAt: at(-1, 12, 10), notes: "Suresh confirmed layout fits. Meera wants ROI sheet for Anita (CFO) before the board meeting. Procurement (Vikram) asked about payment terms 30/60/10." },
  ];

  const tasks = [
    { id: "t1", title: "Send ROI sheet to Meera for the CFO", dealId: "d_kaveri_pal", ownerId: "u_priya", due: dateOnly(1), priority: "high", source: "visit", status: "open" },
    { id: "t2", title: "Book meeting with Anita Rao (CFO)", dealId: "d_kaveri_pal", ownerId: "u_priya", due: dateOnly(0), priority: "high", source: "agent", status: "open", needsReview: true },
    { id: "t3", title: "Send trip log template to Sneha", dealId: "d_deccan_retro", ownerId: "u_aarav", due: dateOnly(-2), priority: "medium", source: "visit", status: "open" },
    { id: "t4", title: "Prepare spec questionnaire for blister line", dealId: "d_bharat_line", ownerId: "u_priya", due: dateOnly(0), priority: "medium", source: "rep", status: "open" },
    { id: "t5", title: "Identify decision maker at Coastal", dealId: "d_coastal_conv", ownerId: "u_karthik", due: dateOnly(2), priority: "medium", source: "agent", status: "open" },
    { id: "t6", title: "Confirm installation window before March", dealId: "d_sahyadri_vis", ownerId: "u_aarav", due: dateOnly(3), priority: "high", source: "visit", status: "open" },
    { id: "t7", title: "Log Nilgiri packing line photos", dealId: "d_nilgiri_pack", ownerId: "u_priya", due: dateOnly(-6), priority: "low", source: "rep", status: "open" },
  ];

  const approvals = [
    { id: "ap1", type: "email", dealId: "d_kaveri_pal", queue: "mine", agent: "Follow-up writer", confidence: 0.86, createdAt: at(-1, 12, 30), status: "pending",
      title: "Follow-up email to Meera Krishnan", reason: "Drafted from yesterday's visit notes",
      payload: { to: "meera@kaverifoods.example", subject: "ROI summary for Anita ahead of the board meeting",
        body: "Hi Meera,\n\nThanks for the time with Suresh yesterday. As promised, I'll send the ROI sheet showing labour savings on the night shift by tomorrow so you can share it with Anita before the board meets.\n\nOn payment terms, Vikram asked about 30/60/10. I'm checking this internally and will confirm.\n\nBest,\nPriya" } },
    { id: "ap2", type: "quote_discount", dealId: "d_sahyadri_vis", queue: "org", agent: "Deal guard", confidence: 1, createdAt: at(-1, 17, 0), status: "pending",
      title: "12% discount on Sahyadri vision QC quote v3", reason: "Above the 10% rep limit; needs manager approval",
      payload: { quoteId: "q2", discount: 12 } },
    { id: "ap3", type: "field_update", dealId: "d_deccan_retro", queue: "mine", agent: "CRM update", confidence: 0.72, createdAt: at(-4, 18, 0), status: "pending",
      title: "Move close date for Deccan retrofit", reason: "Nitin said the budget opens in FY27 Q1",
      payload: { field: "closeDate", from: dateOnly(40), to: dateOnly(105), quote: "Budget for the L2 upgrade only opens next financial year." } },
    { id: "ap4", type: "stakeholder", dealId: "d_coastal_conv", queue: "mine", agent: "Post-meeting analysis", confidence: 0.81, createdAt: at(-3, 16, 0), status: "pending",
      title: "Add Joseph Fernandes as decision maker", reason: "Lakshmi said Joseph signs projects above ₹50L",
      payload: { contactId: "c11", role: "decision_maker" } },
  ];

  const events = [];
  const ev = (entityId, event_type, category, source, daysAgo, summary, actorId = null, metadata = {}) =>
    events.push({ id: "e" + events.length, entity: entityId.startsWith("d_") ? "deal" : "account", entityId, event_type, event_category: category, source,
      occurred_at: at(-daysAgo, 9 + (events.length % 8), (events.length * 7) % 60), summary, actorId, metadata });
  ev("d_kaveri_pal", "deal.created", "pipeline", "rep", 45, "Deal created from Hoskote site visit", "u_priya");
  ev("d_kaveri_pal", "trial.updated", "delivery", "rep", 15, "Showroom demo passed: 24 cpm, no drops", "u_priya");
  ev("d_kaveri_pal", "deal.stage_changed", "pipeline", "rep", 9, "Stage: Trial → Proposal & quote", "u_priya", { from: "trial", to: "proposal" });
  ev("d_kaveri_pal", "quote.sent", "commercial", "rep", 6, "Quote v2 sent (6% discount)", "u_priya");
  ev("d_kaveri_pal", "visit.checked_out", "field", "rep", 1, "Visit at Hoskote plant: technical review, 66 min", "u_priya");
  ev("d_kaveri_pal", "approval.staged", "agent", "agent", 1, "Follow-up writer drafted an email to Meera Krishnan", null);
  ev("d_deccan_retro", "trial.updated", "delivery", "rep", 6, "Trial started: one drive swapped on L2", "u_aarav");
  ev("d_deccan_retro", "voice.command", "field", "voice", 4, "Voice: \"Nitin says budget opens next financial year\"", "u_aarav");
  ev("d_sahyadri_vis", "deal.stage_changed", "pipeline", "rep", 5, "Stage: Proposal & quote → Negotiation", "u_aarav", { from: "proposal", to: "negotiation" });
  ev("d_sahyadri_vis", "approval.staged", "agent", "agent", 1, "Deal guard: 12% discount needs manager approval", null);
  ev("d_coastal_conv", "deal.stage_changed", "pipeline", "rep", 3, "Stage: Discovery → Site survey", "u_karthik", { from: "discovery", to: "survey" });
  ev("d_shakti_amc", "deal.stage_changed", "pipeline", "rep", 10, "Won: PO-ST-2291 received", "u_aarav", { from: "negotiation", to: "won" });
  ev("d_bharat_line", "deal.stage_changed", "pipeline", "rep", 18, "Stage: Site survey → Solution & spec", "u_priya", { from: "survey", to: "spec" });

  return {
    version: 1, me: "u_priya", users, products, accounts, contacts, deals, visits, tasks, approvals, events,
    settings: { repDiscountLimit: 10, currency: "INR", agents: { followup: "draft", crm: "propose", guard: "act", briefing: "act" } },
    chat: [],
  };
}
