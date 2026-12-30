#!/usr/bin/env node
/**
 * ExamDak — 24/7 Cloud Auto-Sync (Zero-Dependency Node 20+ ESM)
 *
 * Monitors BOTH public Telegram source channels via public web preview (`t.me/s/`):
 *   - @SarkariExam_info
 *   - @onlineupdatestn
 *
 * Treats upstream channels strictly as factual event signals:
 *   - Strips all third-party branding, handles, hashtags, promos, and non-official links
 *   - Verifies HTTPS official government/agency links using a strict curated allowlist
 *   - Filters out YouTube promos, generic listicles, and evergreen how-to posts
 *   - Deduplicates against BOTH data/alerts.json AND data/sync_state.json
 *   - Publishes gracefully across 3 targets:
 *       A. Lovable Website API (only when WEBSITE_API_TOKEN is set)
 *       B. Telegram @ExamDak Bot API (only when TELEGRAM_BOT_TOKEN is set)
 *       C. GitHub Pages examdak-site (data/alerts.json, data/sync_state.json, index.html, README.md)
 *
 * Flags:
 *   --dry-run        Preview skipped/parsed/formatted alerts without writing or posting
 *   --test           Run built-in synthetic unit assertions (no network, no writes)
 *   --init-state     Seed data/sync_state.json from current data/alerts.json
 *   --max-per-run N  Cap alerts published per run (1-20, default 10)
 *
 * Safety:
 *   - Never logs secrets or tokens; redacts tokens from any error messages
 *   - Never fabricates official URLs or dead per-post website URLs
 *   - Never bypasses CAPTCHAs or anti-bot gates
 *   - Exits 0 cleanly when no new alerts exist (zero empty commits)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const ALERTS_PATH = path.join(ROOT_DIR, "data", "alerts.json");
const SYNC_STATE_PATH = path.join(ROOT_DIR, "data", "sync_state.json");
const INDEX_PATH = path.join(ROOT_DIR, "index.html");
const README_PATH = path.join(ROOT_DIR, "README.md");

const DEFAULT_CURSORS = {
  sarkariExamLastId: 12742,
  onlineUpdateLastId: 16667,
};

const SOURCES = [
  {
    key: "sarkariExam",
    username: "SarkariExam_info",
    cursorField: "sarkariExamLastId",
    url: "https://t.me/s/SarkariExam_info",
  },
  {
    key: "onlineUpdate",
    username: "onlineupdatestn",
    cursorField: "onlineUpdateLastId",
    url: "https://t.me/s/onlineupdatestn",
  },
];

const BRAND = {
  name: "ExamDak",
  handle: "@ExamDak",
  telegramUrl: "https://t.me/ExamDak",
  websiteUrl: "https://examdak-career-notice-hub.lovable.app",
  website2Url: "https://adityakumar78675-glitch.github.io/examdak/",
  instagramUrl: "https://www.instagram.com/adi_gargreel",
  youtubeUrl: "https://youtube.com/@adityakumarchoudhary1",
};

const DEFAULT_WEBSITE_API_URL =
  "https://examdak-career-notice-hub.lovable.app/api/public/publish-alert";
const DEFAULT_TELEGRAM_CHAT_ID = "@ExamDak";
const DEFAULT_MAX_ALERTS_PER_RUN = 10;
const TELEGRAM_POST_DELAY_MS = 2200;
const FETCH_TIMEOUT_MS = 20000;

export const OFFICIAL_DOMAIN_SUFFIXES = [
  ".gov.in",
  ".nic.in",
  ".edu.in",
  ".ac.in",
  ".org.in",
];

// Derived from arya-job-alerts/src/official-links.mjs
export const VERIFIED_OFFICIAL_HOSTS = [
  "ibps.in",
  "sbi.co.in",
  "nabard.org",
  "afcat.cdac.in",
  "agnipathvayu.cdac.in",
  "joinindiancoastguard.cdac.in",
  "cgept.parikshasaarthi.in",
  "allahabadhighcourt.in",
  "licindia.in",
  "bankofmaharashtra.bank.in",
  "upprpb.in",
  "rrc-wr.com",
  "rrcer.org",
  "bsebdeled.com",
  "upessc.net",
  "upessc.org",
  "ukssscrecruitment.in",
  "jactetonline.com",
  "sugamyatra.up.in",
  "upanganwadibharti.in",
  "innovateindia1.mygov.in",
  "biharboardonline.com",
  "ssgopalganj.in",
  "uiic.co.in",
  "lichousing.com",
  "tataaia.com",
];

// Derived from arya-job-alerts/src/official-links.mjs (ordered specific-first)
export const OFFICIAL_PORTAL_MAP = [
  {
    key: "allahabad-hc",
    label: "Allahabad High Court",
    patterns: [/\ballahabad\s*high\s*court\b/i, /\ballahabad\s*hc\b/i, /\bAHC\b/],
    url: "https://www.allahabadhighcourt.in",
    categoryUrls: {
      "job-form": "https://www.allahabadhighcourt.in/calendar/itemWiseList.jsp?group=7",
      result: "https://www.allahabadhighcourt.in/calendar/itemWiseList.jsp?group=7",
      "admit-card": "https://www.allahabadhighcourt.in/calendar/itemWiseList.jsp?group=7",
      "answer-key": "https://www.allahabadhighcourt.in/calendar/itemWiseList.jsp?group=7",
      "exam-update": "https://www.allahabadhighcourt.in/calendar/itemWiseList.jsp?group=7",
    },
  },
  {
    key: "delhi-hc",
    label: "Delhi High Court",
    patterns: [/\bdelhi\s*high\s*court\b/i, /\bdelhi\s*hc\b/i],
    url: "https://delhihighcourt.nic.in/web/",
    categoryUrls: {
      result: "https://delhihighcourt.nic.in/web/recruitment-results-current",
      "job-form": "https://delhihighcourt.nic.in/web/job-openings",
    },
  },
  {
    key: "sci",
    label: "Supreme Court of India",
    patterns: [/\bsupreme\s*court\b/i, /\bSCI\b/],
    url: "https://www.sci.gov.in",
    categoryUrls: {
      "job-form": "https://www.sci.gov.in/recruitments/",
      result: "https://www.sci.gov.in/recruitments/",
      "admit-card": "https://www.sci.gov.in/recruitments/",
      "answer-key": "https://www.sci.gov.in/recruitments/",
      "exam-update": "https://www.sci.gov.in/recruitments/",
    },
  },
  {
    key: "indian-navy",
    label: "Indian Navy",
    patterns: [/\bindian\s*navy\b/i, /\bjoin\s*indian\s*navy\b/i, /\bINET\b/, /\bSSR\b/],
    url: "https://www.joinindiannavy.gov.in",
    categoryUrls: {
      "job-form": "https://www.joinindiannavy.gov.in/account/login",
      "admit-card": "https://www.joinindiannavy.gov.in/account/login",
      result: "https://www.joinindiannavy.gov.in/account/login",
    },
  },
  {
    key: "indian-army",
    label: "Indian Army",
    patterns: [/\bindian\s*army\b/i, /\bjoin\s*indian\s*army\b/i, /\bTerritorial\s*Army\b/i],
    url: "https://joinindianarmy.nic.in",
    categoryUrls: {
      "job-form": "https://joinindianarmy.nic.in/Authentication.aspx",
      "admit-card": "https://joinindianarmy.nic.in/Authentication.aspx",
    },
  },
  {
    key: "indian-air-force",
    label: "Indian Air Force",
    patterns: [/\bAFCAT\b/i, /\bagniveer\s*vayu\b/i, /\bindian\s*air\s*force\b/i, /\bIAF\b/],
    url: "https://afcat.cdac.in",
  },
  {
    key: "coast-guard-cgept",
    label: "Indian Coast Guard",
    patterns: [/\bCGEPT\b/i],
    url: "https://cgept.parikshasaarthi.in/candidate/login",
  },
  {
    key: "coast-guard-cgcat",
    label: "Indian Coast Guard",
    patterns: [/\bCGCAT\b/i, /\bcoast\s*guard\s+AC\b/i, /\bICG\s+AC\b/i],
    url: "https://joinindiancoastguard.cdac.in/cgcat/",
  },
  {
    key: "coast-guard",
    label: "Indian Coast Guard",
    patterns: [/\bcoast\s*guard\b/i, /\bICG\b/],
    url: "https://joinindiancoastguard.cdac.in",
  },
  {
    key: "assam-rifles",
    label: "Assam Rifles",
    patterns: [/\bassam\s*rifles\b/i],
    url: "https://www.assamrifles.gov.in",
  },
  {
    key: "crpf",
    label: "CRPF",
    patterns: [/\bCRPF\b/i],
    url: "https://rect.crpf.gov.in",
  },
  {
    key: "cisf",
    label: "CISF",
    patterns: [/\bCISF\b/i],
    url: "https://cisfrectt.cisf.gov.in",
  },
  {
    key: "bsf",
    label: "BSF",
    patterns: [/\bBSF\b/i],
    url: "https://rectt.bsf.gov.in",
    categoryUrls: {
      "job-form": "https://rectt.bsf.gov.in/register",
      "admit-card": "https://rectt.bsf.gov.in/dashboard",
      result: "https://rectt.bsf.gov.in/updates",
      "answer-key": "https://rectt.bsf.gov.in/updates",
      "exam-update": "https://rectt.bsf.gov.in/updates",
    },
  },
  {
    key: "ssb",
    label: "SSB",
    patterns: [/\bSSB\b/i, /\bsashastra\s*seema\s*bal\b/i],
    url: "https://ssbrectt.gov.in",
  },
  {
    key: "itbp",
    label: "ITBP",
    patterns: [/\bITBP\b/i],
    url: "https://recruitment.itbpolice.nic.in",
  },
  {
    key: "jeecup",
    label: "JEECUP",
    patterns: [/\bJEECUP\b/i, /\bUP\s*polytechnic\b/i],
    url: "https://jeecup.admissions.nic.in",
  },
  {
    key: "jee-main",
    label: "JEE Main",
    patterns: [/\bJEE\s*Main\b/i, /\bJEE\b/],
    url: "https://jeemain.nta.nic.in",
  },
  {
    key: "neet",
    label: "NEET",
    patterns: [/\bNEET\b/i],
    url: "https://neet.nta.nic.in",
  },
  {
    key: "cuet-pg",
    label: "NTA CUET PG",
    patterns: [/\bCUET\s*[-–]?\s*PG\b/i],
    url: "https://exams.nta.nic.in/cuet-pg/",
  },
  {
    key: "cuet",
    label: "CUET",
    patterns: [/\bCUET\b/i],
    url: "https://cuet.nta.nic.in",
  },
  {
    key: "ugc-net",
    label: "NTA UGC NET",
    patterns: [/\bUGC\s*[-–]?\s*NET\b/i],
    url: "https://ugcnet.nta.nic.in/",
  },
  {
    key: "nta",
    label: "NTA",
    patterns: [/\bNTA\b/i],
    url: "https://nta.ac.in",
  },
  {
    key: "htet",
    label: "HTET (BSEH)",
    patterns: [/\bHTET\b/i, /\bBSEH\b/i],
    url: "https://bseh.org.in",
  },
  {
    key: "ctet",
    label: "CTET",
    patterns: [/\bCTET\b/i],
    url: "https://ctet.nic.in",
  },
  {
    key: "upessc",
    label: "UPESSC",
    patterns: [/\bUPESSC\b/i, /\bUPTET\b/i, /\bUP\s*TET\b/i],
    url: "https://upessc.up.gov.in",
    categoryUrls: {
      "job-form": "https://upessc.up.gov.in/Home/Active_examination",
      "admit-card": "https://apply.upessc.org/",
    },
  },
  {
    key: "kvs-admission",
    label: "KVS",
    patterns: [
      /\bKVS\b.*\b(?:class\s*1|admission|balvatika)\b/i,
      /\bkendriya\s*vidyalaya\b.*\badmission\b/i,
    ],
    url: "https://admission.kvs.gov.in/",
  },
  {
    key: "kvs",
    label: "KVS",
    patterns: [/\bKVS\b/i, /\bkendriya\s*vidyalaya\b/i],
    url: "https://kvs.gov.in/",
  },
  {
    key: "nvs",
    label: "NVS",
    patterns: [/\bNVS\b/i, /\bnavodaya\s*vidyalaya\b/i],
    url: "https://navodaya.gov.in",
  },
  {
    key: "bseb-deled",
    label: "BSEB",
    patterns: [/\bBSEB\b.*\bD\.?\s*El\.?\s*Ed\b/i, /\bbihar\b.*\bD\.?\s*El\.?\s*Ed\b/i],
    url: "https://www.bsebdeled.com/",
  },
  {
    key: "bseb",
    label: "BSEB",
    patterns: [/\bBSEB\b/i, /\bbihar\s*board\b/i],
    url: "https://biharboardonline.bihar.gov.in",
  },
  {
    key: "ugc",
    label: "UGC",
    patterns: [/\bUGC\b/i],
    url: "https://www.ugc.gov.in",
  },
  {
    key: "ssc",
    label: "SSC",
    patterns: [/\bSSC\b/i],
    url: "https://ssc.gov.in",
  },
  {
    key: "upsc",
    label: "UPSC",
    patterns: [/\bUPSC\b/i],
    url: "https://upsc.gov.in",
    categoryUrls: {
      "job-form": "https://upsconline.nic.in/",
      "admit-card": "https://upsconline.nic.in/",
      "exam-update": "https://www.upsc.gov.in/active-examinations/",
    },
  },
  {
    key: "rrc-wr",
    label: "Railway RRC WR",
    patterns: [/\bRRC\s*[-–]?\s*WR\b/i, /\bwestern\s*railway\b.*\bapprentice\b/i],
    url: "https://www.rrc-wr.com/",
    categoryUrls: {
      "job-form": "https://www.rrc-wr.com/tradeapp/Login/index",
    },
  },
  {
    key: "rrc-er",
    label: "Railway RRC ER",
    patterns: [/\bRRC\s*[-–]?\s*ER\b/i, /\beastern\s*railway\b.*\bapprentice\b/i],
    url: "https://www.rrcer.org/notice_board.html",
  },
  {
    key: "ibps-rrb",
    label: "IBPS",
    patterns: [/\bIBPS\s+RRB\b/i],
    url: "https://www.ibps.in/",
  },
  {
    key: "rrb",
    label: "Railway RRB",
    patterns: [/\bRRB\b/i, /\bRRC\b/i, /\brailway\b/i],
    url: "https://www.rrbcdg.gov.in",
    categoryUrls: {
      "job-form": "https://www.rrbapply.gov.in/",
    },
  },
  {
    key: "isro-shar",
    label: "ISRO",
    patterns: [/\bSDSC\s*SHAR\b/i, /\bSHAR\b/i],
    url: "https://apps.shar.gov.in/sdscshar/result1.jsp",
  },
  {
    key: "isro",
    label: "ISRO",
    patterns: [/\bISRO\b/i],
    url: "https://www.isro.gov.in/Careers.html",
  },
  {
    key: "drdo",
    label: "DRDO",
    patterns: [/\bDRDO\b/i],
    url: "https://www.drdo.gov.in",
  },
  {
    key: "aiims",
    label: "AIIMS",
    patterns: [/\bAIIMS\b/i],
    url: "https://www.aiimsexams.ac.in",
  },
  {
    key: "esic",
    label: "ESIC",
    patterns: [/\bESIC\b/i],
    url: "https://www.esic.gov.in",
  },
  {
    key: "epfo",
    label: "EPFO",
    patterns: [/\bEPFO\b/i],
    url: "https://www.epfindia.gov.in",
  },
  {
    key: "fci",
    label: "FCI",
    patterns: [/\bFCI\b/i],
    url: "https://fci.gov.in",
  },
  {
    key: "asrb",
    label: "ASRB ICAR",
    patterns: [/\bASRB\b/i, /\bICAR\b/i],
    url: "https://asrb.gov.in",
  },
  {
    key: "nbems",
    label: "NBEMS",
    patterns: [/\bNBEMS\b/i, /\bnatboard\b/i],
    url: "https://natboard.edu.in/recruit.php",
  },
  {
    key: "iim-cat",
    label: "IIM CAT",
    patterns: [/\bIIM\s*CAT\b/i],
    url: "https://iimcat.ac.in",
  },
  {
    key: "jhtet",
    label: "JHTET (JAC)",
    patterns: [/\bJHTET\b/i],
    url: "https://jactetonline.com/",
  },
  {
    key: "up-anganwadi",
    label: "UP Anganwadi (ICDS)",
    patterns: [/\bUP\s*anganwadi\b/i],
    url: "https://balvikasup.gov.in",
    categoryUrls: {
      "job-form": "https://upanganwadibharti.in/",
      "exam-update": "https://upanganwadibharti.in/",
    },
  },
  {
    key: "bank-of-maharashtra",
    label: "Bank of Maharashtra",
    patterns: [/\bbank\s*of\s*maharashtra\b/i],
    url: "https://bankofmaharashtra.bank.in/current-openings",
  },
  {
    key: "ibps",
    label: "IBPS",
    patterns: [/\bIBPS\b/i],
    url: "https://www.ibps.in",
  },
  {
    key: "sbi",
    label: "SBI",
    patterns: [/\bSBI\b/i, /\bstate\s*bank\s*of\s*india\b/i],
    url: "https://sbi.co.in/web/careers",
  },
  {
    key: "rbi",
    label: "RBI",
    patterns: [/\bRBI\b/i, /\breserve\s*bank\s*of\s*india\b/i],
    url: "https://opportunities.rbi.org.in",
  },
  {
    key: "nabard",
    label: "NABARD",
    patterns: [/\bNABARD\b/i],
    url: "https://www.nabard.org",
  },
  {
    key: "lic",
    label: "LIC",
    patterns: [/\bLIC\b/i],
    url: "https://licindia.in",
  },
  {
    key: "up-police",
    label: "UP Police",
    patterns: [/\bUP\s*police\b/i, /\bUPPB(?:PB)?\b/i, /\bUPPRPB\b/i],
    url: "https://uppbpb.gov.in",
    categoryUrls: {
      "job-form": "https://www.upprpb.in/#/auth/landing",
    },
  },
  {
    key: "upsrtc",
    label: "UPSRTC",
    patterns: [/\bUPSRTC\b/i],
    url: "https://upsrtc.up.gov.in",
    categoryUrls: {
      "job-form": "https://sugamyatra.up.in/recruitment.html",
    },
  },
  {
    key: "upsssc",
    label: "UPSSSC",
    patterns: [/\bUPSSSC\b/i],
    url: "https://upsssc.gov.in",
    categoryUrls: {
      result: "https://upsssc.gov.in/ResultsDire.aspx",
      "job-form": "https://upsssc.gov.in/AllNotifications.aspx",
      "exam-update": "https://upsssc.gov.in/AllNotifications.aspx",
    },
  },
  {
    key: "uppsc",
    label: "UPPSC",
    patterns: [/\bUPPSC\b/i],
    url: "https://uppsc.up.nic.in",
  },
  {
    key: "bpsc",
    label: "BPSC",
    patterns: [/\bBPSC\b/i],
    url: "https://bpsc.bihar.gov.in",
    categoryUrls: {
      "job-form": "https://bpsconline.bihar.gov.in/candidate/login",
    },
  },
  {
    key: "mppsc",
    label: "MPPSC",
    patterns: [/\bMPPSC\b/i],
    url: "https://mppsc.mp.gov.in",
  },
  {
    key: "uksssc",
    label: "UKSSSC",
    patterns: [/\bUKSSSC\b/i],
    url: "https://sssc.uk.gov.in/recruitment-notification/",
    categoryUrls: {
      "job-form": "https://ukssscrecruitment.in/",
      "admit-card": "https://sssc.uk.gov.in/admit-card/",
      result: "https://sssc.uk.gov.in/document-category/result-answer-keys/",
      "answer-key": "https://sssc.uk.gov.in/document-category/result-answer-keys/",
    },
  },
  {
    key: "rpsc",
    label: "RPSC",
    patterns: [/\bRPSC\b/i],
    url: "https://rpsc.rajasthan.gov.in",
  },
  {
    key: "hssc",
    label: "HSSC",
    patterns: [/\bHSSC\b/i],
    url: "https://hssc.gov.in",
  },
  {
    key: "dsssb",
    label: "DSSSB",
    patterns: [/\bDSSSB\b/i],
    url: "https://dsssb.delhi.gov.in",
  },
  {
    key: "nsp",
    label: "National Scholarship Portal",
    patterns: [/\bnational\s+scholarship\s+portal\b/i, /\bNSP\s+scholarship\b/i],
    url: "https://scholarships.gov.in/",
  },
];

// Strict branding & domain bans reused from arya-job-alerts/src/formatter.mjs
const BANNED_BRAND_RE =
  /\b(sarkari\s*result|sarkariresult|sarkari\s*exam|sarkariexam|sarkari_exam|sarkariresultofficial|sarkariresult20\d{2}|online\s*update\s*stm|onlineupdatestm|onlineupdatestn|online\s*yojna|onlineyojna)\b/i;

const BANNED_DOMAIN_RE =
  /(sarkariresult|sarkariexam|onlineupdatestm|onlineupdatestn|onlineyojna|instagram\.com|facebook\.com|fb\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|whatsapp\.com|chat\.whatsapp|telegram\.me|t\.me|bit\.ly|tinyurl\.com|linktr\.ee|cutt\.ly|goo\.gl|shorturl\.at)/i;

const PROMO_LINE_RE =
  /\b(official\s+sarkari|since\s+2009|click\s+below|join\s+us|follow\s+us|download\s+(our\s+)?app|subscribe|share\s+with|bookmark\s+this|instagram\s+page|whatsapp\s+(group|channel)|telegram\s+(group|channel)|youtube\s+channel|facebook\s+page|twitter\s+handle|check\s*&\s*(apply|download)|check\s+all\s+details|link\s+below|tap\s+here)\b/i;

const SKIP_LISTICLE_OR_EVERGREEN_RE =
  /\b(top\s*\d{1,2}\s+(?:government|govt|sarkari|best|latest)\s+(?:jobs?|vacanc|bharti)|best\s+\d{1,2}\s+jobs?|monthly\s+jobs?\s+list|aadha?a?r\s+card\s+(?:photo|name|address|dob|mobile|update|change|download|correction)|pan\s+card\s+(?:correction|update|apply|download|link)|voter\s+id\s+(?:correction|update|download|apply)|driving\s+licen[cs]e\s+apply|how\s+to\s+(?:change|update|make|create|link)\s+(?:aadhaar|aadhar|pan|passport|voter|upi|photo)|resume\s+kaise|bio\s*data\s+kaise|instagram\s+bio|giveaway|paid\s+course|coupon\s+code|live\s+class\s+today|mega\s+quiz|watch\s+now)\b/i;

const STATUS_ONLY_LINE_RE =
  /^(declared(\s+now)?|released(\s+now)?|out(\s+now)?|notification\s+out|result\s+out|admit\s+card\s+out|answer\s+key\s+out|link\s+active|form\s+correction\s*[-–—:]\s*(link\s+active|re-?open|last\s+date\s+today)|last\s+date\s+today|re-?open|new\s+update|updated|short\s+notice)$/i;

const HINDI_INTENT_RULES = [
  { re: /आवेदन\s*(चल\s*रहे|शुरू\s*हो\s*चुके|प्रारंभ)/i, status: "Applications Open", note: "Online applications are currently open." },
  { re: /अंतिम\s*तिथि|आखिरी\s*तारीख/i, status: "Last Date Today", note: "Closing soon — verify the final deadline on the official portal." },
  { re: /परीक्षा\s*तिथि\s*जारी|एग्जाम\s*डेट/i, status: "Exam Date Out", note: "Exam schedule notice has been announced." },
  { re: /परिणाम\s*(जारी|घोषित)|रिजल्ट\s*जारी/i, status: "Released", note: "Result has been released on the official portal." },
  { re: /प्रवेश\s*पत्र|एडमिट\s*कार्ड/i, status: "Admit Card Update", note: "Check official notice for admit card release details." },
  { re: /सब्सिडी|योजना/i, tag: "SarkariYojana" },
  { re: /छात्रवृत्ति|स्कॉलरशिप/i, tag: "Scholarship" },
];

const KNOWN_ORGS = [
  { re: /\bAllahabad\s+High\s+Court\b|\bAHC\b/i, label: "Allahabad High Court" },
  { re: /\bDelhi\s+High\s+Court\b/i, label: "Delhi High Court" },
  { re: /\bSupreme\s+Court\b|\bSCI\b/i, label: "Supreme Court of India" },
  { re: /\bIndian\s+Army\b/i, label: "Indian Army" },
  { re: /\bIndian\s+Navy\b/i, label: "Indian Navy" },
  { re: /\bIndian\s+Air\s*Force\b|\bAFCAT\b|\bAgniveer\s*Vayu\b/i, label: "Indian Air Force" },
  { re: /\bCoast\s+Guard\b|\bICG\b/i, label: "Indian Coast Guard" },
  { re: /\bAssam\s+Rifles\b/i, label: "Assam Rifles" },
  { re: /\bCRPF\b/i, label: "CRPF" },
  { re: /\bBSF\b/i, label: "BSF" },
  { re: /\bCISF\b/i, label: "CISF" },
  { re: /\bSSB\b/i, label: "SSB" },
  { re: /\bITBP\b/i, label: "ITBP" },
  { re: /\bJEECUP\b/i, label: "JEECUP" },
  { re: /\bJEE\b/i, label: "JEE Main" },
  { re: /\bNEET\b/i, label: "NEET" },
  { re: /\bCUET\b/i, label: "CUET" },
  { re: /\bNTA\b/i, label: "NTA" },
  { re: /\bUPSC\b/i, label: "UPSC" },
  { re: /\bSSC\b/i, label: "SSC" },
  { re: /\bIBPS\b/i, label: "IBPS" },
  { re: /\bRRB\b|\bRRC\b|\bRailway\b/i, label: "RRB" },
  { re: /\bBank\s+of\s+Maharashtra\b/i, label: "Bank of Maharashtra" },
  { re: /\bSBI\b/i, label: "SBI" },
  { re: /\bRBI\b/i, label: "RBI" },
  { re: /\bNABARD\b/i, label: "NABARD" },
  { re: /\bISRO\b/i, label: "ISRO" },
  { re: /\bDRDO\b/i, label: "DRDO" },
  { re: /\bUP\s*Police\b|\bUPPB(?:PB)?\b|\bUPPRPB\b/i, label: "UP Police" },
  { re: /\bUPPSC\b/i, label: "UPPSC" },
  { re: /\bUPSSSC\b/i, label: "UPSSSC" },
  { re: /\bUPESSC\b|\bUPTET\b|\bUP\s*TET\b/i, label: "UPESSC" },
  { re: /\bUPSRTC\b/i, label: "UPSRTC" },
  { re: /\bBPSC\b/i, label: "BPSC" },
  { re: /\bBSEB\b|\bBihar\s*Board\b/i, label: "BSEB" },
  { re: /\bRPSC\b/i, label: "RPSC" },
  { re: /\bMPPSC\b/i, label: "MPPSC" },
  { re: /\bUKSSSC\b/i, label: "UKSSSC" },
  { re: /\bHSSC\b/i, label: "HSSC" },
  { re: /\bHTET\b|\bBSEH\b/i, label: "HTET" },
  { re: /\bCTET\b/i, label: "CTET" },
  { re: /\bDSSSB\b/i, label: "DSSSB" },
  { re: /\bKVS\b/i, label: "KVS" },
  { re: /\bNVS\b/i, label: "NVS" },
  { re: /\bAIIMS\b/i, label: "AIIMS" },
  { re: /\bESIC\b/i, label: "ESIC" },
  { re: /\bEPFO\b/i, label: "EPFO" },
  { re: /\bLIC\b/i, label: "LIC" },
  { re: /\bFCI\b/i, label: "FCI" },
  { re: /\bUGC\b/i, label: "UGC" },
];

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>()]+/gi;
const HTTP_ONLY_URL_RE = /http:\/\/[^\s<>()]+/i;
const HANDLE_RE = /@[A-Za-z0-9_]{3,}/g;
const HASHTAG_RE = /#[A-Za-z0-9_.-]+/g;
const EMOJI_AND_DECOR_RE =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0E}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{2190}-\u{21FF}\u{25A0}-\u{25FF}]+/gu;
const DEVANAGARI_RE = /[\u0900-\u097F]/;

const EXAMDAK_WEBSITE_ORIGIN = "https://examdak-career-notice-hub.lovable.app";
const EXAMDAK_WEBSITE_2_ORIGIN = "https://adityakumar78675-glitch.github.io";
const EXAMDAK_WEBSITE_2_BASE_PATH = "/examdak";

const CATEGORY_META = {
  "job-form": { category: "Latest Jobs", badge: "📢", readmeLabel: "Latest Jobs" },
  "admit-card": { category: "Admit Cards", badge: "🎫", readmeLabel: "Admit Cards" },
  result: { category: "Results", badge: "🏆", readmeLabel: "Results" },
  "answer-key": { category: "Answer Keys", badge: "📝", readmeLabel: "Answer Keys" },
  "exam-update": { category: "Exam Updates", badge: "📌", readmeLabel: "Exam Updates" },
};

const DEDUP_STOP_WORDS = new Set([
  "online", "form", "forms", "recruitment", "vacancy", "vacancies", "bharti",
  "apply", "notification", "notice", "short", "pdf", "out", "released",
  "declared", "updated", "update", "updates", "latest", "new", "live",
  "available", "check", "download", "direct", "link", "official", "portal",
  "and", "for", "the", "with", "from", "wise", "zone", "scorecard", "score",
  "card", "cutoff", "cut", "off", "merit", "list", "various", "post", "posts",
  "regular", "exam", "final", "2024", "2025", "2026", "2027", "2028",
  "cen", "advt", "no", "of", "in", "to", "at", "by",
]);

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redactSecrets(text, secrets = []) {
  let out = String(text ?? "");
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join("[REDACTED]");
    }
  }
  return out;
}

function decodeHtmlEntities(input) {
  return String(input || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number.parseInt(n, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function extractBalancedDivInner(html, startIndex) {
  const openTagEnd = html.indexOf(">", startIndex);
  if (openTagEnd === -1) return "";
  let depth = 1;
  let pos = openTagEnd + 1;
  while (pos < html.length && depth > 0) {
    const nextOpen = html.indexOf("<div", pos);
    const nextClose = html.indexOf("</div>", pos);
    if (nextClose === -1) break;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth += 1;
      pos = nextOpen + 4;
    } else {
      depth -= 1;
      if (depth === 0) {
        return html.slice(openTagEnd + 1, nextClose);
      }
      pos = nextClose + 6;
    }
  }
  return "";
}

/**
 * Parses Telegram public web preview HTML (`https://t.me/s/<channel>`).
 * Returns messages sorted ascending by numeric message ID.
 */
export function parseTelegramChannelHtml(html, expectedUsername) {
  const content = String(html || "");
  if (!content) return [];

  const lowerUser = String(expectedUsername || "").toLowerCase();
  const blocks = content.split(/data-post="/).slice(1);
  const byId = new Map();

  for (const block of blocks) {
    const quoteIdx = block.indexOf('"');
    if (quoteIdx === -1) continue;
    const dataPost = block.slice(0, quoteIdx);
    const slashIdx = dataPost.indexOf("/");
    if (slashIdx === -1) continue;

    const chan = dataPost.slice(0, slashIdx).toLowerCase();
    const idStr = dataPost.slice(slashIdx + 1);
    if (lowerUser && chan !== lowerUser) continue;
    const id = Number.parseInt(idStr, 10);
    if (!Number.isInteger(id) || id <= 0) continue;

    const dtMatch = block.match(/datetime="([^"]+)"/);
    const publishedAt =
      dtMatch && !Number.isNaN(Date.parse(dtMatch[1]))
        ? new Date(dtMatch[1]).toISOString()
        : new Date().toISOString();

    const textDivMatch = block.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>/);
    if (!textDivMatch || textDivMatch.index === undefined) continue;
    const innerHtml = extractBalancedDivInner(block, textDivMatch.index);
    if (!innerHtml) continue;

    const entityUrls = [];
    for (const m of innerHtml.matchAll(/href="([^"]+)"/gi)) {
      const decodedUrl = decodeHtmlEntities(m[1]).trim();
      if (/^https?:\/\//i.test(decodedUrl)) {
        entityUrls.push(decodedUrl);
      }
    }

    const withNewlines = innerHtml
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, "");
    const text = decodeHtmlEntities(withNewlines).replace(/\r\n/g, "\n").trim();
    if (!text) continue;

    byId.set(id, {
      id,
      source: expectedUsername,
      publishedAt,
      text,
      entityUrls: [...new Set(entityUrls)],
    });
  }

  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function isVerifiedAgencyHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  return VERIFIED_OFFICIAL_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

/**
 * Strictly validates an official Indian government / verified agency URL.
 * HTTPS ONLY — rejects HTTP, banned domains, social links, shorteners, and unknown hosts.
 */
export function isOfficialUrl(rawUrl, allowedSuffixes = OFFICIAL_DOMAIN_SUFFIXES) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const candidate = rawUrl.trim().replace(/[),.;:!?]+$/, "");
  if (!/^https:\/\//i.test(candidate)) return null;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || BANNED_DOMAIN_RE.test(host) || BANNED_BRAND_RE.test(host)) {
    return null;
  }

  const hasOfficialSuffix = allowedSuffixes.some((suffix) => {
    const clean = suffix.toLowerCase().startsWith(".")
      ? suffix.toLowerCase()
      : `.${suffix.toLowerCase()}`;
    return host.endsWith(clean) && host.length > clean.length;
  });

  if (!hasOfficialSuffix && !isVerifiedAgencyHost(host)) return null;
  return parsed.toString();
}

export function isExamDakWebsiteUrl(rawUrl) {
  const candidate = String(rawUrl || "").trim().replace(/[),.;:!?]+$/, "");
  if (!/^https:\/\//i.test(candidate)) return false;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    return parsed.origin.toLowerCase() === EXAMDAK_WEBSITE_ORIGIN;
  } catch {
    return false;
  }
}

export function isExamDakWebsite2Url(rawUrl) {
  const candidate = String(rawUrl || "").trim().replace(/[),.;:!?]+$/, "");
  if (!/^https:\/\//i.test(candidate)) return false;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.origin.toLowerCase() !== EXAMDAK_WEBSITE_2_ORIGIN) return false;
    return (
      parsed.pathname === EXAMDAK_WEBSITE_2_BASE_PATH ||
      parsed.pathname.startsWith(`${EXAMDAK_WEBSITE_2_BASE_PATH}/`)
    );
  } catch {
    return false;
  }
}

function getAllowedBrandUrls() {
  return [
    BRAND.websiteUrl,
    BRAND.website2Url,
    BRAND.instagramUrl,
    BRAND.youtubeUrl,
  ].filter((u) => /^https:\/\//i.test(u));
}

function normalizeUrlForCompare(url) {
  return String(url || "").trim().replace(/[),.;:!?]+$/, "").replace(/\/+$/, "").toLowerCase();
}

function isUrlAllowedForBrandPost(url, allowedUrls = getAllowedBrandUrls()) {
  if (isOfficialUrl(url)) return true;
  if (isExamDakWebsiteUrl(url)) return true;
  if (isExamDakWebsite2Url(url)) return true;
  const norm = normalizeUrlForCompare(url);
  return allowedUrls.some((u) => normalizeUrlForCompare(u) === norm);
}

function stripAllowedUrls(text, allowedUrls = getAllowedBrandUrls()) {
  const set = new Set(allowedUrls.map(normalizeUrlForCompare));
  return String(text || "").replace(URL_IN_TEXT_RE, (matched) => {
    if (isExamDakWebsiteUrl(matched) || isExamDakWebsite2Url(matched)) return " ";
    if (set.has(normalizeUrlForCompare(matched))) return " ";
    return matched;
  });
}

/**
 * Defense-in-depth residue check: blocks banned brands, non-official URLs,
 * HTTP links, and any handle other than `@ExamDak`.
 */
export function hasForbiddenResidue(text, { allowOwnUrls = true } = {}) {
  const s = String(text || "");
  if (BANNED_BRAND_RE.test(s)) return true;
  if (HTTP_ONLY_URL_RE.test(s)) return true;

  const allowedUrls = allowOwnUrls ? getAllowedBrandUrls() : [];
  const urls = s.match(URL_IN_TEXT_RE) || [];
  for (const url of urls) {
    if (!allowOwnUrls) {
      if (!isOfficialUrl(url)) return true;
    } else if (!isUrlAllowedForBrandPost(url, allowedUrls)) {
      return true;
    }
  }

  const withoutAllowed = allowOwnUrls ? stripAllowedUrls(s, allowedUrls) : s;
  const handles = withoutAllowed.match(HANDLE_RE) || [];
  for (const h of handles) {
    if (h.toLowerCase() !== BRAND.handle.toLowerCase()) return true;
  }

  return false;
}

export function lookupOfficialPortal(text, organization = null, categorySlug = null) {
  const candidates = [text, organization].filter(Boolean).map(String);
  for (const corpus of candidates) {
    for (const entry of OFFICIAL_PORTAL_MAP) {
      if (entry.patterns.some((re) => re.test(corpus))) {
        const categoryUrl =
          categorySlug && entry.categoryUrls ? entry.categoryUrls[categorySlug] : null;
        return {
          key: entry.key,
          label: entry.label,
          url: categoryUrl || entry.url,
        };
      }
    }
  }
  return null;
}

function extractOfficialUrls(rawText, entityUrls = []) {
  const seen = new Set();
  const officialUrls = [];
  let droppedThirdPartyLinksCount = 0;

  const matches = String(rawText || "").match(URL_IN_TEXT_RE) || [];
  const all = [...matches, ...(Array.isArray(entityUrls) ? entityUrls : [])];

  for (const item of all) {
    const key = normalizeUrlForCompare(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const validated = isOfficialUrl(item);
    if (validated) {
      officialUrls.push(validated);
    } else {
      droppedThirdPartyLinksCount += 1;
    }
  }

  return { officialUrls, droppedThirdPartyLinksCount };
}

function cleanLine(rawLine) {
  return String(rawLine || "")
    .replace(URL_IN_TEXT_RE, " ")
    .replace(HANDLE_RE, " ")
    .replace(HASHTAG_RE, " ")
    .replace(EMOJI_AND_DECOR_RE, " ")
    .replace(/[*_`~]/g, "")
    .replace(/^[\s\-•·|>:–—]+/, "")
    .replace(/[\s\-•·|>:–—]+$/, "")
    .replace(/\s*:\s*/g, ": ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function detectOrganization(text) {
  for (const org of KNOWN_ORGS) {
    if (org.re.test(text)) return org.label;
  }
  return null;
}

function classifyCategory(text) {
  const t = String(text || "");

  if (/\b(admit\s*card|hall\s*ticket|call\s*letter|exam\s*city|city\s*intimation)\b/i.test(t)) {
    return { categorySlug: "admit-card", ...CATEGORY_META["admit-card"] };
  }
  if (/\b(answer\s*key|response\s*sheet|question\s*paper)\b/i.test(t)) {
    return { categorySlug: "answer-key", ...CATEGORY_META["answer-key"] };
  }
  if (
    /\b(exam\s*date|cbt[- ]?(?:1|2|i|ii)\s*exam\s*date|skill\s*test\s*date|time\s*table|exam\s*schedule|new\s*exam\s*date)\b/i.test(t) &&
    !/\b(online\s*form|apply\s*online)\b/i.test(t)
  ) {
    return { categorySlug: "exam-update", ...CATEGORY_META["exam-update"] };
  }
  if (/\b(result|score\s*card|marks|merit\s*list|cut\s*off|cutoff|final\s*list|selected\s*list)\b/i.test(t)) {
    return { categorySlug: "result", ...CATEGORY_META.result };
  }
  if (
    /\b(online\s*form|form\s*20\d{2}|vacancy|vacancies|recruitment|posts?|apply\s*online|short\s*notice|notification|bharti)\b/i.test(t)
  ) {
    return { categorySlug: "job-form", ...CATEGORY_META["job-form"] };
  }
  return { categorySlug: "exam-update", ...CATEGORY_META["exam-update"] };
}

function sanitizeTag(raw) {
  return String(raw || "").replace(/[^A-Za-z0-9]/g, "");
}

function makeSlug(title, existingIds = new Set()) {
  const base =
    String(title || "alert")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 68) || "examdak-alert";
  if (!existingIds.has(base)) return base;
  let n = 2;
  while (existingIds.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export function normalizeDedupKey(title, categorySlug = "") {
  const cleanTitle = String(title || "")
    .toLowerCase()
    .replace(/cbt[- ]?ii\b/g, "cbt2")
    .replace(/cbt[- ]?i\b/g, "cbt1")
    .replace(/[^a-z0-9/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = cleanTitle
    .split(" ")
    .filter((tok) => tok && !DEDUP_STOP_WORDS.has(tok))
    .filter((tok) => tok.length > 1 || /^\d$/.test(tok));
  const uniqueSorted = [...new Set(tokens)].sort();
  return `${categorySlug || "any"}::${uniqueSorted.join("-")}`;
}

function extractCoreTokens(title) {
  const cleanTitle = String(title || "")
    .toLowerCase()
    .replace(/cbt[- ]?ii\b/g, "cbt2")
    .replace(/cbt[- ]?i\b/g, "cbt1")
    .replace(/[^a-z0-9/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return new Set(
    cleanTitle
      .split(" ")
      .filter((tok) => tok && !DEDUP_STOP_WORDS.has(tok))
      .filter((tok) => tok.length > 1 || /^\d$/.test(tok))
  );
}

const ROMAN_GRADE_MAP = {
  i: "1",
  ii: "2",
  iii: "3",
  iv: "4",
  v: "5",
  vi: "6",
  vii: "7",
  viii: "8",
  ix: "9",
  x: "10",
};

function extractCycleCodes(text) {
  const matches = String(text || "").match(/\b\d{1,2}\/20\d{2}\b/g) || [];
  return new Set(matches.map((m) => m.toLowerCase()));
}

function extractGradeCodes(text) {
  const re = /\b(?:gr|grade)\.?\s*[-–—]?\s*(viii|vii|vi|iv|ix|iii|ii|i|v|x|\d{1,2})\b/gi;
  const codes = new Set();
  for (const m of String(text || "").matchAll(re)) {
    const raw = m[1].toLowerCase();
    codes.add(ROMAN_GRADE_MAP[raw] || String(Number.parseInt(raw, 10)));
  }
  return codes;
}

function setsConflict(aSet, bSet) {
  if (aSet.size === 0 || bSet.size === 0) return false;
  for (const code of aSet) {
    if (bSet.has(code)) return false;
  }
  return true;
}

function hasConflictingCycleCodes(aText, bText) {
  if (setsConflict(extractCycleCodes(aText), extractCycleCodes(bText))) return true;
  if (setsConflict(extractGradeCodes(aText), extractGradeCodes(bText))) return true;
  return false;
}

/**
 * Checks whether a candidate alert duplicates an existing alert or seenKey.
 */
export function isDuplicateAlert(candidate, existingAlerts, seenKeys = new Set(), seenSourceIds = new Set()) {
  const sourceKey = candidate.sourceKey || "";
  if (sourceKey && seenSourceIds.has(sourceKey)) {
    return { duplicate: true, reason: `Source message already processed (${sourceKey})` };
  }

  const candKey = normalizeDedupKey(candidate.title, candidate.categorySlug);
  if (seenKeys.has(candKey)) {
    return { duplicate: true, reason: `Matched seen dedup key (${candKey})` };
  }

  const candTokens = extractCoreTokens(candidate.title);
  const candOrg = (candidate.organization || "").toLowerCase();

  for (const existing of existingAlerts) {
    if (existing.categorySlug !== candidate.categorySlug) continue;
    const exKey = normalizeDedupKey(existing.title, existing.categorySlug);
    if (exKey === candKey) {
      return { duplicate: true, reason: `Exact key match with "${existing.title}"` };
    }

    if (hasConflictingCycleCodes(candidate.title, existing.title)) continue;

    const exTokens = extractCoreTokens(existing.title);
    if (candTokens.size === 0 || exTokens.size === 0) continue;

    let intersection = 0;
    for (const tok of candTokens) {
      if (exTokens.has(tok)) intersection += 1;
    }
    const union = candTokens.size + exTokens.size - intersection;
    const jaccard = union > 0 ? intersection / union : 0;
    const smaller = Math.min(candTokens.size, exTokens.size);
    const containment = smaller > 0 ? intersection / smaller : 0;

    const exOrg = (existing.organization || "").toLowerCase();
    const sameOrg = candOrg && exOrg && candOrg === exOrg;

    // Strict enough to avoid merging "SBI PO" vs "SBI Clerk", while catching
    // concise aliases like "RRB ALP Result 2026" vs "RRB ALP CEN 01/2026 Zone-Wise Result & Cutoff 2026".
    if (jaccard >= 0.72) {
      return { duplicate: true, reason: `High overlap (${jaccard.toFixed(2)}) with "${existing.title}"` };
    }
    if (sameOrg && containment >= 0.99 && intersection >= 2 && candTokens.size <= 4) {
      return { duplicate: true, reason: `Subset match with "${existing.title}"` };
    }
  }

  return { duplicate: false, reason: null };
}

/**
 * Parses a raw Telegram web-preview message into a clean ExamDak alert object
 * (or returns `{ shouldSkip: true, skipReason }`).
 */
export function parseMessageToAlert(msg) {
  const rawText = String(msg?.text || "").trim();
  if (!rawText) {
    return { shouldSkip: true, skipReason: "Empty message body" };
  }

  const linesOnlyUrls = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .every((l) => /^https?:\/\/\S+$/i.test(l));
  if (linesOnlyUrls) {
    if (/(youtube\.com|youtu\.be)/i.test(rawText)) {
      return { shouldSkip: true, skipReason: "YouTube link promo" };
    }
    return { shouldSkip: true, skipReason: "URL-only message with no factual alert" };
  }

  const { officialUrls, droppedThirdPartyLinksCount } = extractOfficialUrls(
    rawText,
    msg?.entityUrls || []
  );

  const rawLines = rawText.split(/\r?\n/);
  let title = null;
  let status = null;
  let vacancies = "";
  let eligibility = "";
  let posts = "";
  const datesObj = {
    startDate: null,
    lastDate: null,
    examDate: null,
    admitCardDate: null,
    resultDate: null,
    feeLastDate: null,
    correctionDate: null,
    other: [],
  };
  const dateRows = [];
  const notes = [];
  const extraTags = new Set();

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Extract Hindi intent into original English metadata; never copy raw third-party Hindi prose.
    if (DEVANAGARI_RE.test(trimmed)) {
      if (SKIP_LISTICLE_OR_EVERGREEN_RE.test(trimmed)) {
        return { shouldSkip: true, skipReason: "Filtered listicle / evergreen how-to / promo" };
      }
      for (const rule of HINDI_INTENT_RULES) {
        if (rule.re.test(trimmed)) {
          if (rule.status && !status) status = rule.status;
          if (rule.note && notes.length < 3 && !notes.includes(rule.note)) {
            notes.push(rule.note);
          }
          if (rule.tag) extraTags.add(rule.tag);
        }
      }
      const hindiVac = trimmed.match(/([\d,]+)\s*पदों?/);
      if (hindiVac && !vacancies) {
        vacancies = hindiVac[1];
      }

      // If no English title yet, rescue a clean English headline from a mixed line
      // like "RRB ALP Result 2026 जारी!" (discarding all Devanagari words).
      if (
        !title &&
        !BANNED_BRAND_RE.test(trimmed) &&
        !PROMO_LINE_RE.test(trimmed) &&
        !BANNED_DOMAIN_RE.test(trimmed)
      ) {
        const englishOnly = cleanLine(trimmed.replace(/[\u0900-\u097F]+/g, " "))
          .replace(/[!|–—:\-]+$/g, "")
          .trim();
        const englishWords = englishOnly.match(/[A-Za-z0-9][A-Za-z0-9./-]*/g) || [];
        const hasLetters = /[A-Za-z]{3,}/.test(englishOnly);
        if (hasLetters && englishWords.length >= 3 && englishOnly.length >= 10) {
          if (SKIP_LISTICLE_OR_EVERGREEN_RE.test(englishOnly)) {
            return { shouldSkip: true, skipReason: "Filtered listicle / evergreen how-to / promo" };
          }
          title = englishOnly;
        }
      }
      continue;
    }

    if (
      BANNED_BRAND_RE.test(trimmed) ||
      PROMO_LINE_RE.test(trimmed) ||
      BANNED_DOMAIN_RE.test(trimmed)
    ) {
      continue;
    }

    const strippedCheck = trimmed
      .replace(URL_IN_TEXT_RE, "")
      .replace(HASHTAG_RE, "")
      .replace(HANDLE_RE, "")
      .replace(EMOJI_AND_DECOR_RE, "")
      .trim();
    if (!strippedCheck) continue;

    const line = cleanLine(trimmed);
    if (!line || line.length < 3) continue;

    const kv = line.match(/^([^:]{2,36}):\s*(.+)$/);
    if (kv) {
      const keyRaw = kv[1].trim();
      const key = keyRaw.toLowerCase();
      const val = kv[2].trim();

      if (BANNED_BRAND_RE.test(val) || BANNED_DOMAIN_RE.test(val)) continue;

      if (/^(start\s*date|apply\s*start|registration\s*start|application\s*begin)/.test(key)) {
        datesObj.startDate = val;
        dateRows.push({ label: "Start Date", value: val });
        continue;
      }
      if (/^(last\s*date|closing\s*date|apply\s*last|end\s*date)/.test(key)) {
        datesObj.lastDate = val;
        dateRows.push({ label: "Last Date", value: val });
        continue;
      }
      if (/^(for\s*|cbt[- ]?(?:1|2|i|ii)\s*)?exam\s*date/.test(key)) {
        datesObj.examDate = val;
        dateRows.push({ label: keyRaw, value: val });
        continue;
      }
      if (/admit\s*card\s*date/.test(key)) {
        datesObj.admitCardDate = val;
        dateRows.push({ label: "Admit Card Date", value: val });
        continue;
      }
      if (/result\s*date/.test(key)) {
        datesObj.resultDate = val;
        dateRows.push({ label: "Result Date", value: val });
        continue;
      }
      if (/fee\s*last\s*date/.test(key)) {
        datesObj.feeLastDate = val;
        dateRows.push({ label: "Fee Last Date", value: val });
        continue;
      }
      if (/correction\s*date/.test(key)) {
        datesObj.correctionDate = val;
        dateRows.push({ label: "Correction Date", value: val });
        continue;
      }
      if (/date/.test(key)) {
        datesObj.other.push(`${keyRaw}: ${val}`);
        dateRows.push({ label: keyRaw, value: val });
        continue;
      }
      if (/^(total|total\s*posts?|vacanc(?:y|ies)|no\.?\s*of\s*posts?)/.test(key)) {
        vacancies = val.replace(/\bposts?\b/i, "").trim() || val;
        continue;
      }
      if (/^(eligibility|qualification)/.test(key)) {
        eligibility = val;
        continue;
      }
      if (/^(posts?|post\s*names?)/.test(key)) {
        posts = val;
        continue;
      }
      if (/\bshort\s*notice\b/i.test(val) && !title) {
        title = keyRaw;
        status = status || "Short Notice";
        continue;
      }

      if (notes.length < 4 && val.length <= 80) {
        notes.push(`${keyRaw}: ${val}`);
      }
      continue;
    }

    if (!title) {
      if (STATUS_ONLY_LINE_RE.test(line)) {
        status = status || line;
        continue;
      }
      let cleanedTitle = line.replace(/\s*!\s*$/, "").trim();

      const outSuffix = cleanedTitle.match(/\s*[-–—|:]\s*(out|released|declared|available|live)$/i);
      if (outSuffix) {
        status = status || (/\bexam\s*date\b/i.test(cleanedTitle) ? "Exam Date Out" : "Released");
        cleanedTitle = cleanedTitle.slice(0, outSuffix.index).trim();
      }

      const shortNoticeSuffix = cleanedTitle.match(/\s*[:\-–—]\s*short\s*notice$/i);
      if (shortNoticeSuffix) {
        status = status || "Short Notice";
        cleanedTitle = cleanedTitle.slice(0, shortNoticeSuffix.index).trim();
      }

      cleanedTitle = cleanedTitle.replace(/\bCard(20\d{2})\b/g, "Card $1");

      const vacMatch = cleanedTitle.match(/(?<![/\-])\b([\d,]{2,})\s*(vacanc(?:y|ies)|posts?)\b/i);
      if (vacMatch && !vacancies) {
        const numeric = vacMatch[1].replace(/,/g, "");
        const looksLikeYear =
          /^(19|20)\d{2}$/.test(numeric) && /\b\d{2}\/20\d{2}\b/.test(cleanedTitle);
        if (!looksLikeYear) vacancies = vacMatch[1];
      }

      title = cleanedTitle;
      continue;
    }

    if (notes.length < 4 && line.length <= 100) {
      notes.push(line);
    }
  }

  if (!title || title.length < 8) {
    return { shouldSkip: true, skipReason: "No actionable English alert title after sanitization" };
  }

  // Filter out generic listicles, evergreen how-tos, and non-event promos
  const checkCorpus = `${title} ${posts} ${notes.join(" ")}`;
  if (SKIP_LISTICLE_OR_EVERGREEN_RE.test(checkCorpus)) {
    return { shouldSkip: true, skipReason: "Filtered listicle / evergreen how-to / promo" };
  }

  if (hasForbiddenResidue(checkCorpus, { allowOwnUrls: false })) {
    return { shouldSkip: true, skipReason: "Residual third-party branding/handle/URL in parsed fields" };
  }

  const { categorySlug, category, badge } = classifyCategory(checkCorpus);
  const organization = detectOrganization(checkCorpus);

  if (/\b(scholarship|fellowship)\b/i.test(checkCorpus)) extraTags.add("Scholarship");
  if (/\b(yojana|yojna|policy|subsidy|pension|awas\s+yojana)\b/i.test(checkCorpus)) {
    extraTags.add("SarkariYojana");
  }
  if (/\b(bank|sbi|ibps|rbi|nabard|bank\s+of\s+maharashtra)\b/i.test(checkCorpus)) {
    extraTags.add("BankJobs");
  }

  // Official HTTPS URL resolution (message first, curated allowlist fallback second; never fabricated)
  let officialUrl = officialUrls[0] || "";
  let officialUrlSource = officialUrl ? "message" : "none";
  let officialPortalNote = null;

  if (!officialUrl) {
    const portal = lookupOfficialPortal(checkCorpus, organization, categorySlug);
    if (portal) {
      const verified = isOfficialUrl(portal.url);
      if (verified) {
        officialUrl = verified;
        officialUrlSource = "lookup";
      }
    }
  }

  if (!officialUrl) {
    officialPortalNote =
      "Check the respective official government portal for verification and direct links.";
  }

  if (!status) {
    if (categorySlug === "admit-card") status = "Admit Card Update";
    else if (categorySlug === "result") status = "Released";
    else if (categorySlug === "answer-key") status = "Released";
    else if (categorySlug === "job-form") status = "Active";
    else status = "Updated";
  }

  const tagSet = new Set();
  const catTag = sanitizeTag(category.replace(/s$/i, ""));
  if (catTag) tagSet.add(catTag);
  if (organization) tagSet.add(sanitizeTag(organization));
  for (const t of extraTags) tagSet.add(sanitizeTag(t));
  tagSet.add("GovtJobs");
  tagSet.add("ExamDak");

  // Keep notes concise and strictly original / factual
  const cleanNotes = notes
    .filter((n) => n && !BANNED_BRAND_RE.test(n) && !BANNED_DOMAIN_RE.test(n))
    .slice(0, 4);
  if (cleanNotes.length === 0) {
    cleanNotes.push(
      officialUrl
        ? `Verify official notification details and dates directly on ${new URL(officialUrl).hostname.replace(/^www\./i, "")}.`
        : "Verify official notification details and dates on the respective government portal."
    );
  }

  const sourceKey = `${msg.source}/${msg.id}`;

  return {
    shouldSkip: false,
    skipReason: null,
    droppedThirdPartyLinksCount,
    officialUrlSource,
    officialPortalNote,
    sourceKey,
    datesObj,
    badge,
    alert: {
      sourceMessageId: msg.id,
      source: msg.source,
      publishedAt: msg.publishedAt || new Date().toISOString(),
      category,
      categorySlug,
      status,
      title,
      organization: organization || "",
      vacancies,
      eligibility,
      posts,
      dates: dateRows,
      notes: cleanNotes,
      officialUrl,
      websiteUrl: BRAND.websiteUrl,
      tags: [...tagSet].filter(Boolean),
    },
  };
}

export function formatTelegramPost(alert, { websiteUrl = "", officialPortalNote = null } = {}) {
  const meta = CATEGORY_META[alert.categorySlug] || CATEGORY_META["exam-update"];
  const lines = [];
  const statusSuffix = alert.status ? ` — ${alert.status}` : "";
  lines.push(`${meta.badge} ${alert.category.toUpperCase()}${statusSuffix}`);
  lines.push(alert.title);
  lines.push("");

  const details = [];
  if (alert.organization) details.push(`• Body: ${alert.organization}`);
  if (alert.posts) details.push(`• Posts: ${alert.posts}`);
  if (alert.vacancies) details.push(`• Total Vacancies: ${alert.vacancies}`);
  if (alert.eligibility) details.push(`• Eligibility: ${alert.eligibility}`);
  for (const d of alert.dates || []) {
    if (d?.label && d?.value) details.push(`• ${d.label}: ${d.value}`);
  }
  for (const n of alert.notes || []) {
    details.push(`• Note: ${n}`);
  }
  if (details.length > 0) {
    lines.push(...details, "");
  }

  const resolvedWebsite =
    websiteUrl && isExamDakWebsiteUrl(websiteUrl) ? websiteUrl : BRAND.websiteUrl;
  lines.push("Website:", resolvedWebsite, "");

  const derivedSlug = alert.id || "";
  const website2 = derivedSlug
    ? `${BRAND.website2Url}#alert/${encodeURIComponent(derivedSlug)}`
    : BRAND.website2Url;
  lines.push("Website 2:", website2, "");

  if (alert.officialUrl && isOfficialUrl(alert.officialUrl)) {
    lines.push("Official Link:", alert.officialUrl, "");
  } else {
    lines.push(
      `Official Portal: ${
        officialPortalNote ||
        "Check the respective official government portal for verification and direct links."
      }`,
      ""
    );
  }

  lines.push(`Instagram: ${BRAND.instagramUrl}`);
  lines.push(`YouTube: ${BRAND.youtubeUrl}`, "");

  if (alert.tags?.length) {
    lines.push(alert.tags.map((t) => `#${sanitizeTag(t)}`).join(" "));
  }
  lines.push(`${BRAND.name} | ${BRAND.handle}`);

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function buildWebhookPayload(parsed) {
  const a = parsed.alert;
  return {
    id: a.id,
    sourceMessageId: a.sourceMessageId,
    publishedAt: a.publishedAt,
    outputMode: "detailed",
    brand: { name: BRAND.name, handle: BRAND.handle },
    category: a.category,
    categorySlug: a.categorySlug,
    status: a.status,
    title: a.title,
    organization: a.organization || null,
    vacancies: a.vacancies || null,
    eligibility: a.eligibility || null,
    posts: a.posts || null,
    dates: parsed.datesObj,
    notes: a.notes,
    officialUrl: a.officialUrl || null,
    officialUrls: a.officialUrl ? [a.officialUrl] : [],
    officialUrlSource: parsed.officialUrlSource,
    officialPortalNote: parsed.officialPortalNote,
    tags: a.tags.map((t) => `#${sanitizeTag(t)}`),
    meta: {
      droppedThirdPartyLinksCount: parsed.droppedThirdPartyLinksCount,
      hasOfficialUrl: Boolean(a.officialUrl),
      sanitized: true,
    },
  };
}

async function fetchChannelMessages(source) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(source.url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; ExamDakAutoSync/1.0; +https://adityakumar78675-glitch.github.io/examdak/)",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}`, messages: [] };
    }
    const html = await res.text();
    if (!html.includes("data-post=")) {
      return {
        ok: false,
        reason: "Public preview returned no message list (preview disabled or gated)",
        messages: [],
      };
    }
    const messages = parseTelegramChannelHtml(html, source.username);
    return { ok: true, reason: null, messages };
  } catch (err) {
    return {
      ok: false,
      reason: err?.name === "AbortError" ? "Timeout" : err?.message || "Network error",
      messages: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

async function publishToWebsiteApi(payload, apiUrl, apiToken) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}`, url: null };
    }

    const rawUrl =
      body?.url ??
      body?.results?.[0]?.url ??
      body?.items?.[0]?.url ??
      body?.data?.url ??
      null;

    let validatedUrl = null;
    if (rawUrl && typeof rawUrl === "string") {
      try {
        const origin = new URL(apiUrl).origin;
        const resolved = /^https?:\/\//i.test(rawUrl.trim())
          ? rawUrl.trim()
          : new URL(rawUrl.trim(), origin).toString();
        if (isExamDakWebsiteUrl(resolved)) validatedUrl = resolved;
      } catch {
        validatedUrl = null;
      }
    }

    return { ok: true, status: res.status, url: validatedUrl };
  } catch (err) {
    return {
      ok: false,
      reason: redactSecrets(
        err?.name === "AbortError" ? "Timeout" : err?.message || "Network error",
        [apiToken]
      ),
      url: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sendToTelegramBot(text, botToken, chatId) {
  if (hasForbiddenResidue(text, { allowOwnUrls: true })) {
    return { ok: false, reason: "Blocked by final residue safety check", messageId: null };
  }

  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: controller.signal,
      });

      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }

      if (res.status === 429 && attempt < 2) {
        const retryAfter = Number(body?.parameters?.retry_after || 5);
        const waitMs = Math.min(Math.max(retryAfter, 1), 60) * 1000;
        console.log(`[TELEGRAM] Rate-limited (429); retrying in ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }

      if (!res.ok || !body?.ok) {
        return {
          ok: false,
          reason: redactSecrets(`HTTP ${res.status}`, [botToken]),
          messageId: null,
        };
      }

      return {
        ok: true,
        messageId: typeof body?.result?.message_id === "number" ? body.result.message_id : null,
      };
    } catch (err) {
      if (attempt < 2) {
        await sleep(2000);
        continue;
      }
      return {
        ok: false,
        reason: redactSecrets(
          err?.name === "AbortError" ? "Timeout" : err?.message || "Network error",
          [botToken]
        ),
        messageId: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, reason: "Exhausted retries", messageId: null };
}

function seedSyncState(alerts, existingState = null) {
  const maxTgId = alerts.reduce(
    (max, a) => (typeof a?.tgMessageId === "number" && a.tgMessageId > max ? a.tgMessageId : max),
    215
  );
  const seenKeys = new Set(Array.isArray(existingState?.seenKeys) ? existingState.seenKeys : []);
  for (const a of alerts) {
    if (a?.title) {
      seenKeys.add(normalizeDedupKey(a.title, a.categorySlug || ""));
    }
  }

  return {
    sarkariExamLastId:
      typeof existingState?.sarkariExamLastId === "number"
        ? existingState.sarkariExamLastId
        : DEFAULT_CURSORS.sarkariExamLastId,
    onlineUpdateLastId:
      typeof existingState?.onlineUpdateLastId === "number"
        ? existingState.onlineUpdateLastId
        : DEFAULT_CURSORS.onlineUpdateLastId,
    nextFallbackTgMessageId: Math.max(
      typeof existingState?.nextFallbackTgMessageId === "number"
        ? existingState.nextFallbackTgMessageId
        : 0,
      maxTgId + 1
    ),
    lastRunAt: existingState?.lastRunAt || null,
    lastSyncedAt: existingState?.lastSyncedAt || null,
    totalSynced: existingState?.totalSynced || 0,
    seenSourceIds: Array.isArray(existingState?.seenSourceIds)
      ? existingState.seenSourceIds.slice(-1000)
      : [],
    seenKeys: [...seenKeys].slice(-2000),
  };
}

function updateIndexAndReadmeCounts(alerts) {
  const total = alerts.length;
  const counts = {
    "job-form": 0,
    "admit-card": 0,
    result: 0,
    "answer-key": 0,
    "exam-update": 0,
  };
  for (const a of alerts) {
    if (Object.prototype.hasOwnProperty.call(counts, a.categorySlug)) {
      counts[a.categorySlug] += 1;
    }
  }

  if (fs.existsSync(INDEX_PATH)) {
    let html = fs.readFileSync(INDEX_PATH, "utf8");
    html = html.replace(
      /content="\d+\+?\s+verified live alerts/gi,
      `content="${total} verified live alerts`
    );
    html = html.replace(
      /<span id="live-badge-text">\d+\+?\s+Verified Alerts<\/span>/i,
      `<span id="live-badge-text">${total} Verified Alerts</span>`
    );
    fs.writeFileSync(INDEX_PATH, html, "utf8");
  }

  if (fs.existsSync(README_PATH)) {
    let md = fs.readFileSync(README_PATH, "utf8");
    md = md.replace(
      /\*\*\d+\+?\s+verified live alerts\*\*/i,
      `**${total} verified live alerts**`
    );
    md = md.replace(/- \*\*Latest Jobs\*\* \(\d+\)/i, `- **Latest Jobs** (${counts["job-form"]})`);
    md = md.replace(/- \*\*Admit Cards\*\* \(\d+\)/i, `- **Admit Cards** (${counts["admit-card"]})`);
    md = md.replace(/- \*\*Results\*\* \(\d+\)/i, `- **Results** (${counts.result})`);
    md = md.replace(/- \*\*Answer Keys\*\* \(\d+\)/i, `- **Answer Keys** (${counts["answer-key"]})`);
    md = md.replace(/- \*\*Exam Updates\*\* \(\d+\)/i, `- **Exam Updates** (${counts["exam-update"]})`);
    fs.writeFileSync(README_PATH, md, "utf8");
  }

  return { total, counts };
}

function runSelfTests() {
  console.log("=== ExamDak Auto-Sync Self-Tests ===");

  // 1. HTML preview parsing for @SarkariExam_info + @onlineupdatestn
  const sampleSarkariHtml = `
    <div class="tgme_widget_message" data-post="SarkariExam_info/12750">
      <div class="tgme_widget_message_text js-message_text">
        <b>RRB ALP CEN 01/2026 CBT-II Exam Date - Out</b><br/>
        CBT-II Exam Date : <b>02 – 03 February 2027</b><br/>
        <a href="http://Sarkariresult.com.cm/">Sarkariresult.com.cm</a> #SarkariExam #RRB<br/>
        (Official Sarkari Result Since 2009)<br/>
        <a href="https://www.instagram.com/sarkariresult.com.cm_">Instagram</a>
      </div>
      <time datetime="2026-12-30T06:53:48+00:00"></time>
    </div>
    <div class="tgme_widget_message" data-post="SarkariExam_info/12751">
      <div class="tgme_widget_message_text js-message_text">
        <b>BPSC Special Test Recruitment 2027</b><br/>
        Total : 450 Posts<br/>
        Start Date : 05 January 2027<br/>
        Last Date : 25 January 2027<br/>
        Official: <a href="https://bpsconline.bihar.gov.in/candidate/login">Apply</a><br/>
        Insecure: <a href="http://bpsconline.bihar.gov.in/insecure">Bad HTTP</a>
      </div>
      <time datetime="2026-12-30T08:00:00+00:00"></time>
    </div>`;

  const parsedSarkari = parseTelegramChannelHtml(sampleSarkariHtml, "SarkariExam_info");
  assert.equal(parsedSarkari.length, 2);
  assert.equal(parsedSarkari[0].id, 12750);
  assert.equal(parsedSarkari[1].id, 12751);

  const alert0 = parseMessageToAlert(parsedSarkari[0]);
  assert.equal(alert0.shouldSkip, false);
  assert.equal(alert0.alert.categorySlug, "exam-update");
  assert.equal(alert0.alert.organization, "RRB");
  assert.equal(alert0.alert.officialUrl, "https://www.rrbcdg.gov.in/");
  assert.equal(alert0.officialUrlSource, "lookup");
  assert.equal(hasForbiddenResidue(formatTelegramPost(alert0.alert)), false);

  const alert1 = parseMessageToAlert(parsedSarkari[1]);
  assert.equal(alert1.shouldSkip, false);
  assert.equal(alert1.alert.categorySlug, "job-form");
  assert.equal(alert1.alert.vacancies, "450");
  assert.equal(alert1.alert.officialUrl, "https://bpsconline.bihar.gov.in/candidate/login");
  assert.equal(alert1.droppedThirdPartyLinksCount >= 1, true);

  // 2. @onlineupdatestn HTML + promo/listicle/evergreen/YouTube filtering
  const sampleOnlineHtml = `
    <div class="tgme_widget_message" data-post="onlineupdatestn/16680">
      <div class="tgme_widget_message_text"><a href="https://youtu.be/abc123">https://youtu.be/abc123</a></div>
      <time datetime="2026-12-30T05:48:09+00:00"></time>
    </div>
    <div class="tgme_widget_message" data-post="onlineupdatestn/16681">
      <div class="tgme_widget_message_text">
        Top 10 Government Jobs – January 2027<br/>
        <a href="https://onlineupdatestm.onlineyojna.com/top-10-jobs/">Link</a>
      </div>
      <time datetime="2026-12-30T06:00:00+00:00"></time>
    </div>
    <div class="tgme_widget_message" data-post="onlineupdatestn/16682">
      <div class="tgme_widget_message_text">
        Aadhaar Card में Photo Change करें!<br/>
        <a href="https://onlineupdatestm.onlineyojna.com/aadhar-photo/">Link</a>
      </div>
      <time datetime="2026-12-30T06:10:00+00:00"></time>
    </div>
    <div class="tgme_widget_message" data-post="onlineupdatestn/16683">
      <div class="tgme_widget_message_text">
        RRB ALP Result 2026 जारी&#33;<br/>
        रिजल्ट चेक करें<br/>
        <a href="https://onlineupdatestm.onlineyojna.com/rrb-alp-result-2026/">Link</a>
      </div>
      <time datetime="2026-12-30T07:01:05+00:00"></time>
    </div>`;

  const parsedOnline = parseTelegramChannelHtml(sampleOnlineHtml, "onlineupdatestn");
  assert.equal(parsedOnline.length, 4);
  assert.equal(parseMessageToAlert(parsedOnline[0]).shouldSkip, true); // YouTube
  assert.equal(parseMessageToAlert(parsedOnline[1]).shouldSkip, true); // Listicle
  assert.equal(parseMessageToAlert(parsedOnline[2]).shouldSkip, true); // Evergreen Aadhaar
  const rrbDup = parseMessageToAlert(parsedOnline[3]);
  assert.equal(rrbDup.shouldSkip, false);
  assert.equal(rrbDup.alert.categorySlug, "result");

  // 3. Deduplication against existing RRB ALP Result alert (without blocking CBT-II Exam Date)
  const existing = [
    {
      title: "RRB ALP CEN 01/2026 Zone-Wise Result & Cutoff 2026",
      categorySlug: "result",
      organization: "RRB",
    },
    {
      title: "SBI PO Final Result 2026",
      categorySlug: "result",
      organization: "SBI",
    },
  ];
  assert.equal(isDuplicateAlert(rrbDup.alert, existing).duplicate, true);
  assert.equal(isDuplicateAlert(alert0.alert, existing).duplicate, false);
  assert.equal(
    isDuplicateAlert(
      { title: "SBI Clerk Final Result 2026", categorySlug: "result", organization: "SBI" },
      existing
    ).duplicate,
    false
  );
  assert.equal(
    isDuplicateAlert(
      { title: "RRB ALP CEN 01/2025 Zone-Wise Result 2026", categorySlug: "result", organization: "RRB" },
      existing
    ).duplicate,
    false
  );

  // Roman & numeric grade suffixes must stay distinct (e.g. Gr-I vs Gr-III, Grade 1 vs Grade 3)
  const gradeExisting = [
    {
      title: "Railway RRB Technician Gr-I Result / Score Card 2026",
      categorySlug: "result",
      organization: "RRB",
    },
    {
      title: "Railway RRB Technician Grade 1 Signal Result 2026",
      categorySlug: "result",
      organization: "RRB",
    },
  ];
  assert.equal(
    isDuplicateAlert(
      { title: "Railway RRB Technician Gr-III Result, Cutoff & Score Card 2026", categorySlug: "result", organization: "RRB" },
      gradeExisting
    ).duplicate,
    false
  );
  assert.equal(
    isDuplicateAlert(
      { title: "Railway RRB Technician Gr-II Result 2026", categorySlug: "result", organization: "RRB" },
      gradeExisting
    ).duplicate,
    false
  );
  assert.equal(
    isDuplicateAlert(
      { title: "Railway RRB Technician Gr-IV Result 2026", categorySlug: "result", organization: "RRB" },
      gradeExisting
    ).duplicate,
    false
  );
  assert.equal(
    isDuplicateAlert(
      { title: "Railway RRB Technician Grade 3 Signal Result 2026", categorySlug: "result", organization: "RRB" },
      gradeExisting
    ).duplicate,
    false
  );
  // Same grade expressed as Roman vs numeric should NOT conflict
  assert.equal(
    isDuplicateAlert(
      { title: "Railway RRB Technician Gr-I Signal Result 2026", categorySlug: "result", organization: "RRB" },
      gradeExisting
    ).duplicate,
    true
  );

  // 4. Official URL & residue guards
  assert.equal(isOfficialUrl("https://ssc.gov.in/portal"), "https://ssc.gov.in/portal");
  assert.equal(isOfficialUrl("http://ssc.gov.in/portal"), null); // block HTTP
  assert.equal(isOfficialUrl("https://sarkariresult.com.cm/test"), null);
  assert.equal(isOfficialUrl("https://onlineupdatestm.onlineyojna.com/test"), null);
  assert.equal(isOfficialUrl("https://bit.ly/3abc"), null);
  assert.equal(isOfficialUrl("https://sbi.co.in/web/careers"), "https://sbi.co.in/web/careers");
  assert.equal(hasForbiddenResidue("Check @SarkariExam_info"), true);
  assert.equal(hasForbiddenResidue("Visit http://ssc.gov.in"), true);
  assert.equal(hasForbiddenResidue("Visit https://onlineupdatestm.onlineyojna.com"), true);
  assert.equal(hasForbiddenResidue("ExamDak | @ExamDak\nhttps://ssc.gov.in"), false);

  console.log("PASS: All synthetic parser, filter, dedup, official-link, and residue assertions passed!");
}

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    test: false,
    initState: false,
    maxPerRun: DEFAULT_MAX_ALERTS_PER_RUN,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--test") opts.test = true;
    else if (arg === "--init-state") opts.initState = true;
    else if (arg === "--max-per-run") {
      const n = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(n) && n >= 1 && n <= 20) opts.maxPerRun = n;
      i += 1;
    } else if (arg.startsWith("--max-per-run=")) {
      const n = Number.parseInt(arg.slice("--max-per-run=".length), 10);
      if (Number.isInteger(n) && n >= 1 && n <= 20) opts.maxPerRun = n;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.test) {
    runSelfTests();
    return;
  }

  const alerts = readJson(ALERTS_PATH, []);
  if (!Array.isArray(alerts)) {
    throw new Error("data/alerts.json must be a JSON array.");
  }

  const existingState = readJson(SYNC_STATE_PATH, null);
  const state = seedSyncState(alerts, existingState);

  if (opts.initState) {
    writeJsonAtomic(SYNC_STATE_PATH, state);
    console.log(
      `[INIT] Seeded data/sync_state.json (${state.seenKeys.length} seenKeys, cursors: sarkariExam=${state.sarkariExamLastId}, onlineUpdate=${state.onlineUpdateLastId}, nextFallbackTgMessageId=${state.nextFallbackTgMessageId}).`
    );
    return;
  }

  const websiteApiToken = String(process.env.WEBSITE_API_TOKEN || "").trim();
  const websiteApiUrl = String(process.env.WEBSITE_API_URL || "").trim() || DEFAULT_WEBSITE_API_URL;
  const telegramBotToken = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const telegramChatId = String(process.env.TELEGRAM_CHAT_ID || "").trim() || DEFAULT_TELEGRAM_CHAT_ID;

  console.log(`=== ExamDak Cloud Auto-Sync (${opts.dryRun ? "DRY-RUN" : "LIVE"}) ===`);
  console.log(
    `Existing alerts: ${alerts.length} | Cursors: sarkariExam=${state.sarkariExamLastId}, onlineUpdate=${state.onlineUpdateLastId}`
  );
  console.log(
    `Channels: Website API=${websiteApiToken ? "enabled" : "off (secret unset)"} | Telegram Bot=${telegramBotToken ? "enabled" : "off (secret unset)"} | GitHub Pages=enabled`
  );

  const seenKeys = new Set(state.seenKeys);
  const seenSourceIds = new Set(state.seenSourceIds);
  const existingIds = new Set(alerts.map((a) => a.id).filter(Boolean));
  const workingAlerts = [...alerts];

  const candidateMessages = [];
  const channelMaxSeen = {};

  for (const source of SOURCES) {
    const cursor = state[source.cursorField] || 0;
    const result = await fetchChannelMessages(source);
    if (!result.ok) {
      console.warn(`[WARN] ${source.username}: ${result.reason} (continuing gracefully)`);
      continue;
    }

    const newer = result.messages.filter((m) => m.id > cursor);
    const maxId = result.messages.reduce((max, m) => Math.max(max, m.id), cursor);
    channelMaxSeen[source.cursorField] = maxId;

    console.log(
      `[FETCH] @${source.username}: ${result.messages.length} preview msgs, ${newer.length} newer than #${cursor} (latest=#${maxId})`
    );
    for (const m of newer) {
      candidateMessages.push({ source, msg: m });
    }
  }

  // Process oldest first for chronological ordering
  candidateMessages.sort((a, b) => Date.parse(a.msg.publishedAt) - Date.parse(b.msg.publishedAt));

  const accepted = [];
  const skipped = [];

  for (const entry of candidateMessages) {
    if (accepted.length >= opts.maxPerRun) {
      console.log(`[CAP] Reached max ${opts.maxPerRun} alerts/run; remaining queued for next run.`);
      break;
    }

    const parsed = parseMessageToAlert(entry.msg);
    if (parsed.shouldSkip) {
      skipped.push({ sourceKey: `${entry.source.username}/${entry.msg.id}`, reason: parsed.skipReason });
      continue;
    }

    const dup = isDuplicateAlert(
      { ...parsed.alert, sourceKey: parsed.sourceKey },
      workingAlerts,
      seenKeys,
      seenSourceIds
    );
    if (dup.duplicate) {
      skipped.push({ sourceKey: parsed.sourceKey, reason: `DUPLICATE: ${dup.reason}` });
      continue;
    }

    // Reserve slug and track for intra-batch dedup
    const slug = makeSlug(parsed.alert.title, existingIds);
    parsed.alert.id = slug;
    existingIds.add(slug);

    const previewPost = formatTelegramPost(parsed.alert, {
      officialPortalNote: parsed.officialPortalNote,
    });
    if (hasForbiddenResidue(previewPost, { allowOwnUrls: true })) {
      skipped.push({ sourceKey: parsed.sourceKey, reason: "SAFETY: Final residue guard blocked post" });
      continue;
    }

    // Track intra-batch dedup immediately so cross-channel dupes in the same run are dropped
    workingAlerts.push(parsed.alert);
    seenKeys.add(normalizeDedupKey(parsed.alert.title, parsed.alert.categorySlug));
    seenSourceIds.add(parsed.sourceKey);

    accepted.push({ source: entry.source, parsed });
  }

  console.log(`Parsed summary: ${accepted.length} unique new alert(s) | ${skipped.length} skipped`);
  for (const s of skipped) {
    console.log(`  [SKIP] ${s.sourceKey}: ${s.reason}`);
  }

  if (opts.dryRun) {
    for (let i = 0; i < accepted.length; i += 1) {
      const { parsed } = accepted[i];
      console.log(
        `\n--- [DRY-RUN NEW ${i + 1}/${accepted.length}] ${parsed.sourceKey} (url=${parsed.officialUrlSource}, dropped=${parsed.droppedThirdPartyLinksCount}) ---`
      );
      console.log(JSON.stringify(parsed.alert, null, 2));
    }
    console.log("\n[DRY-RUN] No files modified and no external APIs called.");
    return;
  }

  if (accepted.length === 0) {
    console.log("[DONE] No new unique active alerts found. Exiting 0 with no file changes.");
    return;
  }

  // Publish accepted alerts
  const publishedAlerts = [];
  for (let i = 0; i < accepted.length; i += 1) {
    const { source, parsed } = accepted[i];
    const alert = { ...parsed.alert };
    let liveWebsiteUrl = BRAND.websiteUrl;

    // A. Lovable Website API (optional)
    if (websiteApiToken) {
      const whPayload = buildWebhookPayload(parsed);
      const wh = await publishToWebsiteApi(whPayload, websiteApiUrl, websiteApiToken);
      if (wh.ok) {
        if (wh.url) {
          liveWebsiteUrl = wh.url;
          alert.websiteUrl = wh.url;
        }
        console.log(`[WEBSITE] Published ${parsed.sourceKey} (HTTP ${wh.status}${wh.url ? " url captured" : ""})`);
      } else {
        console.warn(`[WEBSITE] Failed ${parsed.sourceKey}: ${wh.reason} (continuing gracefully)`);
      }
    }

    // B. Telegram @ExamDak Bot API (optional)
    let assignedTgMsgId = null;
    if (telegramBotToken) {
      const tgText = formatTelegramPost(alert, {
        websiteUrl: liveWebsiteUrl,
        officialPortalNote: parsed.officialPortalNote,
      });
      const tg = await sendToTelegramBot(tgText, telegramBotToken, telegramChatId);
      if (tg.ok) {
        assignedTgMsgId = tg.messageId;
        console.log(`[TELEGRAM] Posted ${parsed.sourceKey} -> msg_id=${tg.messageId}`);
      } else {
        console.warn(`[TELEGRAM] Failed ${parsed.sourceKey}: ${tg.reason} (using fallback ID)`);
      }
      if (i < accepted.length - 1) {
        await sleep(TELEGRAM_POST_DELAY_MS);
      }
    }

    if (typeof assignedTgMsgId !== "number") {
      assignedTgMsgId = state.nextFallbackTgMessageId;
      state.nextFallbackTgMessageId += 1;
    }

    // Remove internal helper fields before writing data/alerts.json
    const finalRecord = {
      id: alert.id,
      tgMessageId: assignedTgMsgId,
      publishedAt: alert.publishedAt,
      category: alert.category,
      categorySlug: alert.categorySlug,
      status: alert.status,
      title: alert.title,
      organization: alert.organization,
      vacancies: alert.vacancies,
      eligibility: alert.eligibility,
      posts: alert.posts,
      dates: alert.dates,
      notes: alert.notes,
      officialUrl: alert.officialUrl,
      websiteUrl: alert.websiteUrl,
      tags: alert.tags,
    };

    publishedAlerts.push(finalRecord);
    state[source.cursorField] = Math.max(state[source.cursorField] || 0, parsed.alert.sourceMessageId);
  }

  // Advance cursors for channels we completely processed (not capped)
  const hitCap = candidateMessages.length > opts.maxPerRun && accepted.length >= opts.maxPerRun;
  if (!hitCap) {
    for (const [cursorField, maxId] of Object.entries(channelMaxSeen)) {
      if (typeof maxId === "number" && maxId > (state[cursorField] || 0)) {
        state[cursorField] = maxId;
      }
    }
  }

  // C. GitHub Pages update (alerts.json newest-first + index.html + README.md + sync_state.json)
  const combined = [...publishedAlerts.reverse(), ...alerts];
  combined.sort((a, b) => {
    const dt = Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0);
    if (dt !== 0) return dt;
    return (b.tgMessageId || 0) - (a.tgMessageId || 0);
  });

  writeJsonAtomic(ALERTS_PATH, combined);
  const stats = updateIndexAndReadmeCounts(combined);

  const nowIso = new Date().toISOString();
  state.lastRunAt = nowIso;
  state.lastSyncedAt = nowIso;
  state.totalSynced = (state.totalSynced || 0) + publishedAlerts.length;
  state.seenKeys = [...seenKeys].slice(-2000);
  state.seenSourceIds = [...seenSourceIds].slice(-1000);
  writeJsonAtomic(SYNC_STATE_PATH, state);

  console.log(
    `[DONE] Added ${publishedAlerts.length} alert(s). Total alerts: ${stats.total} | Cursors: sarkariExam=${state.sarkariExamLastId}, onlineUpdate=${state.onlineUpdateLastId}`
  );
}

const isCliEntrypoint =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isCliEntrypoint) {
  main().catch((err) => {
    const secrets = [
      process.env.WEBSITE_API_TOKEN || "",
      process.env.TELEGRAM_BOT_TOKEN || "",
    ];
    console.error(`[ERROR] ${redactSecrets(err?.message || err, secrets)}`);
    process.exit(1);
  });
}
