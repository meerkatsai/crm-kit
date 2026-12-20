/* ==========================================================================
   CRM Design Kit — Vertical config
   One object per vertical. The UI kit never hard-codes nouns, stages or KPIs:
   swap the vertical, the same components render a different CRM.
   Add a vertical by copying a block and editing labels/stages/records.
   ========================================================================== */
const CRM_VERTICALS = {
  saas: {
    label: "B2B SaaS",
    currency: "USD", locale: "en-US",
    nouns: { record: "Opportunity", records: "Opportunities", person: "Contacts", org: "Accounts", value: "ARR" },
    nav: [["home", "Home"], ["inbox", "Inbox"], ["building", "Accounts"], ["users", "Contacts"], ["kanban", "Opportunities"], ["check", "Tasks"], ["zap", "Sequences"], ["chart", "Reports"]],
    stages: ["Lead", "Qualified", "Demo", "Proposal", "Closed won"],
    health: { success: "On track", pending: "Stalled", danger: "At risk", info: "New" },
    kpis: [["Open pipeline", "$1.24M", "+12%", "up"], ["Win rate", "27%", "+3 pts", "up"], ["Avg. sales cycle", "41 days", "−4 days", "up"], ["Meetings booked", "38", "−6%", "down"]],
    detailFields: [["Source", "Outbound · LinkedIn"], ["Segment", "Mid-market"], ["Competitor", "Salesforce"]],
    records: [
      ["Northwind — Platform rollout", "Northwind Logistics", "Priya Raman", "AK", 48000, 2, "success", "Security review Thu"],
      ["Acme Health — Expansion", "Acme Health", "Daniel Ortiz", "PS", 126000, 3, "pending", "Waiting on legal"],
      ["Brightline — Pilot", "Brightline Retail", "Mei Chen", "SC", 18000, 1, "info", "Discovery call Mon"],
      ["Halcyon Bank — Enterprise", "Halcyon Bank", "Tom Becker", "AK", 240000, 3, "danger", "Champion left"],
      ["Orbit Freight — Renewal", "Orbit Freight", "Lena Fischer", "PS", 64000, 4, "success", "Signed"],
      ["Kestrel AI — Starter", "Kestrel AI", "Ravi Iyer", "SC", 9600, 0, "info", "Inbound demo request"],
    ],
  },

  realestate: {
    label: "Real estate",
    currency: "USD", locale: "en-US",
    nouns: { record: "Deal", records: "Deals", person: "Buyers", org: "Listings", value: "Price" },
    nav: [["home", "Home"], ["inbox", "Enquiries"], ["building", "Listings"], ["users", "Buyers"], ["kanban", "Deals"], ["calendar", "Site visits"], ["zap", "Automations"], ["chart", "Reports"]],
    stages: ["New enquiry", "Site visit", "Negotiation", "Under contract", "Closed"],
    health: { success: "Hot", pending: "Warm", danger: "Cold", info: "New" },
    kpis: [["Active listings", "64", "+5", "up"], ["Site visits (7d)", "23", "+18%", "up"], ["Under contract", "$8.9M", "+$1.2M", "up"], ["Avg. days on market", "37", "+6", "down"]],
    detailFields: [["Property type", "3 BHK · Condo"], ["Budget", "$650k – $720k"], ["Financing", "Pre-approved"]],
    records: [
      ["12 Harbor View, Unit 4B", "Harbor View Condos", "Ana Lopez", "MR", 685000, 2, "success", "Counter-offer due Fri"],
      ["88 Elm Street", "Elm Street Homes", "James Park", "JS", 1240000, 1, "pending", "Second visit Sat"],
      ["Lakeside Villa 7", "Lakeside Estates", "Sara Novak", "MR", 2150000, 3, "success", "Inspection Tue"],
      ["Midtown Loft 1203", "Midtown Lofts", "Omar Haddad", "KT", 540000, 0, "info", "Callback requested"],
      ["Pine Ridge Lot 22", "Pine Ridge", "Grace Liu", "JS", 310000, 2, "danger", "Went silent 9 days"],
      ["Bayfront Penthouse", "Bayfront Tower", "Victor Hale", "KT", 3900000, 4, "success", "Closed"],
    ],
  },

  clinic: {
    label: "Clinic",
    currency: "INR", locale: "en-IN",
    nouns: { record: "Treatment plan", records: "Treatment plans", person: "Patients", org: "Doctors", value: "Plan value" },
    nav: [["home", "Home"], ["inbox", "Enquiries"], ["users", "Patients"], ["calendar", "Appointments"], ["kanban", "Treatment plans"], ["check", "Follow-ups"], ["zap", "Reminders"], ["chart", "Reports"]],
    stages: ["Enquiry", "Booked", "Consulted", "In treatment", "Follow-up"],
    health: { success: "Confirmed", pending: "Awaiting", danger: "No-show", info: "New" },
    kpis: [["New patients (30d)", "142", "+11%", "up"], ["Show rate", "86%", "+2 pts", "up"], ["Revenue (30d)", "₹18.4L", "+7%", "up"], ["Follow-ups overdue", "27", "+9", "down"]],
    detailFields: [["Doctor", "Dr. Meera Nair"], ["Channel", "WhatsApp"], ["Preferred slot", "Weekday evenings"]],
    records: [
      ["Aligners — 9 month plan", "Dr. Meera Nair", "Rohit Sharma", "MN", 185000, 3, "success", "Tray 4 fitting Wed"],
      ["Root canal + crown", "Dr. Arjun Rao", "Fatima Khan", "AR", 42000, 2, "pending", "Awaiting X-ray"],
      ["Implant consultation", "Dr. Meera Nair", "Suresh Iyer", "MN", 95000, 1, "info", "Booked Thu 6pm"],
      ["Whitening", "Dr. Kavya Das", "Neha Gupta", "KD", 12000, 1, "danger", "Missed slot"],
      ["Braces review", "Dr. Arjun Rao", "Aditya Menon", "AR", 8000, 4, "success", "Review in 6 weeks"],
      ["Scaling + polish", "Dr. Kavya Das", "Lakshmi P", "KD", 3500, 0, "info", "Asked for pricing"],
    ],
  },

  insurance: {
    label: "Insurance broker",
    currency: "GBP", locale: "en-GB",
    nouns: { record: "Policy", records: "Policies", person: "Clients", org: "Carriers", value: "Premium" },
    nav: [["home", "Home"], ["inbox", "Submissions"], ["users", "Clients"], ["building", "Carriers"], ["kanban", "Policies"], ["calendar", "Renewals"], ["zap", "Workflows"], ["chart", "Reports"]],
    stages: ["Quote", "Underwriting", "Offer", "Bound", "Renewal"],
    health: { success: "On track", pending: "Info needed", danger: "Lapsing", info: "New" },
    kpis: [["Gross written premium", "£2.1M", "+9%", "up"], ["Quotes in flight", "86", "+14", "up"], ["Bind rate", "34%", "−2 pts", "down"], ["Renewals due (30d)", "19", "", "up"]],
    detailFields: [["Line", "Commercial property"], ["Carrier", "Aviva"], ["Renewal date", "14 Mar 2027"]],
    records: [
      ["Fleet cover — 24 vehicles", "Harrow Transport Ltd", "Ian Walsh", "HB", 38400, 1, "pending", "Claims history requested"],
      ["Commercial property", "Greenfield Bakeries", "Ruth Adeyemi", "CM", 12600, 2, "success", "Offer sent"],
      ["Cyber liability", "Ledgerline Fintech", "Arun Patel", "HB", 21000, 0, "info", "Quote by Fri"],
      ["Professional indemnity", "Moss & Partners LLP", "Claire Moss", "JD", 8900, 3, "success", "Bound"],
      ["Employers liability", "Northgate Care Homes", "Paul Reid", "CM", 15200, 4, "danger", "Lapses in 6 days"],
      ["Marine cargo", "Solent Imports", "Hannah Cole", "JD", 27500, 1, "pending", "Survey pending"],
    ],
  },

  education: {
    label: "Admissions",
    currency: "GBP", locale: "en-GB",
    nouns: { record: "Application", records: "Applications", person: "Applicants", org: "Programmes", value: "Tuition" },
    nav: [["home", "Home"], ["inbox", "Enquiries"], ["users", "Applicants"], ["book", "Programmes"], ["kanban", "Applications"], ["calendar", "Interviews"], ["zap", "Journeys"], ["chart", "Reports"]],
    stages: ["Enquiry", "Applied", "Interview", "Offer", "Enrolled"],
    health: { success: "Complete", pending: "Docs pending", danger: "Withdrawn risk", info: "New" },
    kpis: [["Applications", "1,284", "+16%", "up"], ["Offer rate", "41%", "+4 pts", "up"], ["Deposits paid", "312", "+28", "up"], ["Docs pending", "96", "+12", "down"]],
    detailFields: [["Intake", "September 2027"], ["Fee status", "International"], ["Agent", "Direct"]],
    records: [
      ["MSc Data Science", "MSc Data Science", "Ananya Rao", "LB", 28500, 2, "success", "Interview Wed 10:00"],
      ["MBA (Full-time)", "MBA", "Kwame Mensah", "OT", 42000, 3, "pending", "Transcript missing"],
      ["BSc Psychology", "BSc Psychology", "Sofia Rossi", "LB", 19500, 1, "info", "Personal statement in"],
      ["LLM Commercial Law", "LLM", "Hiro Tanaka", "EW", 24000, 3, "danger", "Offer not accepted"],
      ["MA Design", "MA Design", "Isla Murray", "OT", 21000, 4, "success", "Deposit paid"],
      ["MSc Finance", "MSc Finance", "Dev Malhotra", "EW", 31000, 0, "info", "Webinar attendee"],
    ],
  },
};

if (typeof module !== "undefined") module.exports = CRM_VERTICALS;
