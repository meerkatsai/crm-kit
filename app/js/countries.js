// Countries for the About-you page: the phone's country code tells us the country, and the country
// gives sensible defaults for currency, time zone, number and date format, and the working week.
// Everything stays editable. Countries spanning several time zones list them, main one first.

const MF = [1, 2, 3, 4, 5], MS = [1, 2, 3, 4, 5, 6], ST = [7, 1, 2, 3, 4];
// [iso, name, dial, currency, timezones, dateFormat, numberFormat, workingDays, weekStart]
const ROWS = [
  ["IN", "India", "91", "INR", ["Asia/Kolkata"], "DD/MM/YYYY", "en-IN", MS, 1],
  ["US", "United States", "1", "USD", ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"], "MM/DD/YYYY", "en-US", MF, 7],
  ["CA", "Canada", "1", "CAD", ["America/Toronto", "America/Winnipeg", "America/Edmonton", "America/Vancouver", "America/Halifax", "America/St_Johns"], "YYYY-MM-DD", "en-CA", MF, 7],
  ["GB", "United Kingdom", "44", "GBP", ["Europe/London"], "DD/MM/YYYY", "en-GB", MF, 1],
  ["IE", "Ireland", "353", "EUR", ["Europe/Dublin"], "DD/MM/YYYY", "en-IE", MF, 1],
  ["AE", "United Arab Emirates", "971", "AED", ["Asia/Dubai"], "DD/MM/YYYY", "en-AE", MF, 1],
  ["SA", "Saudi Arabia", "966", "SAR", ["Asia/Riyadh"], "DD/MM/YYYY", "en-SA", ST, 7],
  ["QA", "Qatar", "974", "QAR", ["Asia/Qatar"], "DD/MM/YYYY", "en-QA", ST, 7],
  ["KW", "Kuwait", "965", "KWD", ["Asia/Kuwait"], "DD/MM/YYYY", "en-KW", ST, 7],
  ["OM", "Oman", "968", "OMR", ["Asia/Muscat"], "DD/MM/YYYY", "en-OM", ST, 7],
  ["BH", "Bahrain", "973", "BHD", ["Asia/Bahrain"], "DD/MM/YYYY", "en-BH", ST, 7],
  ["EG", "Egypt", "20", "EGP", ["Africa/Cairo"], "DD/MM/YYYY", "en-EG", ST, 7],
  ["IL", "Israel", "972", "ILS", ["Asia/Jerusalem"], "DD/MM/YYYY", "en-IL", ST, 7],
  ["SG", "Singapore", "65", "SGD", ["Asia/Singapore"], "DD/MM/YYYY", "en-SG", MF, 1],
  ["MY", "Malaysia", "60", "MYR", ["Asia/Kuala_Lumpur"], "DD/MM/YYYY", "en-MY", MF, 1],
  ["ID", "Indonesia", "62", "IDR", ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"], "DD/MM/YYYY", "id-ID", MF, 1],
  ["TH", "Thailand", "66", "THB", ["Asia/Bangkok"], "DD/MM/YYYY", "th-TH", MF, 1],
  ["VN", "Vietnam", "84", "VND", ["Asia/Ho_Chi_Minh"], "DD/MM/YYYY", "vi-VN", MS, 1],
  ["PH", "Philippines", "63", "PHP", ["Asia/Manila"], "MM/DD/YYYY", "en-PH", MF, 7],
  ["BD", "Bangladesh", "880", "BDT", ["Asia/Dhaka"], "DD/MM/YYYY", "en-BD", [7, 1, 2, 3, 4], 7],
  ["PK", "Pakistan", "92", "PKR", ["Asia/Karachi"], "DD/MM/YYYY", "en-PK", MF, 1],
  ["LK", "Sri Lanka", "94", "LKR", ["Asia/Colombo"], "DD/MM/YYYY", "en-LK", MF, 1],
  ["NP", "Nepal", "977", "NPR", ["Asia/Kathmandu"], "YYYY-MM-DD", "en-NP", [7, 1, 2, 3, 4, 5], 7],
  ["CN", "China", "86", "CNY", ["Asia/Shanghai"], "YYYY-MM-DD", "zh-CN", MF, 1],
  ["HK", "Hong Kong", "852", "HKD", ["Asia/Hong_Kong"], "DD/MM/YYYY", "en-HK", MF, 7],
  ["JP", "Japan", "81", "JPY", ["Asia/Tokyo"], "YYYY-MM-DD", "ja-JP", MF, 7],
  ["KR", "South Korea", "82", "KRW", ["Asia/Seoul"], "YYYY-MM-DD", "ko-KR", MF, 7],
  ["AU", "Australia", "61", "AUD", ["Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide", "Australia/Perth"], "DD/MM/YYYY", "en-AU", MF, 1],
  ["NZ", "New Zealand", "64", "NZD", ["Pacific/Auckland"], "DD/MM/YYYY", "en-NZ", MF, 1],
  ["DE", "Germany", "49", "EUR", ["Europe/Berlin"], "DD.MM.YYYY", "de-DE", MF, 1],
  ["FR", "France", "33", "EUR", ["Europe/Paris"], "DD/MM/YYYY", "fr-FR", MF, 1],
  ["ES", "Spain", "34", "EUR", ["Europe/Madrid"], "DD/MM/YYYY", "es-ES", MF, 1],
  ["IT", "Italy", "39", "EUR", ["Europe/Rome"], "DD/MM/YYYY", "it-IT", MF, 1],
  ["NL", "Netherlands", "31", "EUR", ["Europe/Amsterdam"], "DD/MM/YYYY", "nl-NL", MF, 1],
  ["BE", "Belgium", "32", "EUR", ["Europe/Brussels"], "DD/MM/YYYY", "nl-BE", MF, 1],
  ["CH", "Switzerland", "41", "CHF", ["Europe/Zurich"], "DD.MM.YYYY", "de-CH", MF, 1],
  ["SE", "Sweden", "46", "SEK", ["Europe/Stockholm"], "YYYY-MM-DD", "sv-SE", MF, 1],
  ["PL", "Poland", "48", "PLN", ["Europe/Warsaw"], "DD.MM.YYYY", "pl-PL", MF, 1],
  ["TR", "Türkiye", "90", "TRY", ["Europe/Istanbul"], "DD.MM.YYYY", "tr-TR", MF, 1],
  ["ZA", "South Africa", "27", "ZAR", ["Africa/Johannesburg"], "YYYY-MM-DD", "en-ZA", MF, 7],
  ["NG", "Nigeria", "234", "NGN", ["Africa/Lagos"], "DD/MM/YYYY", "en-NG", MF, 1],
  ["KE", "Kenya", "254", "KES", ["Africa/Nairobi"], "DD/MM/YYYY", "en-KE", MF, 1],
  ["BR", "Brazil", "55", "BRL", ["America/Sao_Paulo", "America/Manaus", "America/Recife"], "DD/MM/YYYY", "pt-BR", MF, 7],
  ["MX", "Mexico", "52", "MXN", ["America/Mexico_City", "America/Tijuana", "America/Cancun"], "DD/MM/YYYY", "es-MX", MF, 7],
  ["AR", "Argentina", "54", "ARS", ["America/Argentina/Buenos_Aires"], "DD/MM/YYYY", "es-AR", MF, 7],
  ["CO", "Colombia", "57", "COP", ["America/Bogota"], "DD/MM/YYYY", "es-CO", MF, 7],
  ["CL", "Chile", "56", "CLP", ["America/Santiago"], "DD/MM/YYYY", "es-CL", MF, 1],
];

export const COUNTRIES = ROWS.map(([iso, name, dial, currency, timezones, dateFormat, numberFormat, workingDays, weekStart]) =>
  ({ iso, name, dial, currency, timezones, dateFormat, numberFormat, workingDays, weekStart }));
export const byIso = (iso) => COUNTRIES.find((c) => c.iso === iso);

// +1 is the US and Canada; the longest matching code wins (+971 before +97…).
const BY_DIAL = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);
/** The country a number in +<code>… form belongs to, or null. */
export function countryFromPhone(phone) {
  const digits = String(phone || "").replace(/[^\d+]/g, "");
  if (!digits.startsWith("+")) return null;
  return BY_DIAL.find((c) => digits.slice(1).startsWith(c.dial)) || null;
}

/** "+91 98765 43210" or "098765 43210" with India picked → "+919876543210". */
export function toE164(phone, country) {
  let d = String(phone || "").trim().replace(/[\s().-]/g, "");
  if (d.startsWith("00")) d = "+" + d.slice(2);
  if (!d.startsWith("+") && country) d = "+" + country.dial + d.replace(/^0+/, "");
  return /^\+[1-9]\d{7,14}$/.test(d) ? d : null;
}

/** The browser's own time zone, if it belongs to the country: a better first guess than the capital's. */
export function guessTimezone(country) {
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return country.timezones.includes(mine) ? mine : country.timezones[0];
}

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD.MM.YYYY"];
export const TEAM_SIZES = [["1", "Just me"], ["2-10", "2 to 10"], ["11-50", "11 to 50"], ["51-200", "51 to 200"], ["201+", "More than 200"]];
export const INDUSTRIES = ["Pharmaceuticals", "Medical devices", "FMCG and consumer goods", "Industrial equipment", "Building materials",
  "Agriculture and agri-inputs", "Automotive", "Chemicals", "Electronics", "Food and beverage", "Financial services", "Insurance",
  "Real estate", "Education", "Logistics", "Software and IT", "Telecom", "Other"];
export const ROLES = ["Founder or CEO", "Head of sales", "Sales manager", "Sales rep", "Operations", "Other"];
