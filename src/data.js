/* =========================================================
   PRODUCT IMAGE IMPORTS
========================================================= */

import handHeldDetector from "./assets/products/hand-held-metal-detector.png";
import doorFrameDetector from "./assets/products/door-frame-metal-detector.png";
import deepSearchDetector from "./assets/products/deep-search-metal-detector.png";
import underVehicleMirror from "./assets/products/under-vehicle-search-mirror.png";
import letterBombDetector from "./assets/products/letter-bomb-detector.png";
import securityInspectionSystem from "./assets/products/security-inspection-system.png";
import client01 from "./assets/clients/client-01.jpeg";
import client02 from "./assets/clients/client-02.jpeg";
import client03 from "./assets/clients/client-03.jpeg";
import client04 from "./assets/clients/client-04.jpeg";
import client05 from "./assets/clients/client-05.jpeg";
import client06 from "./assets/clients/client-06.jpeg";
import client07 from "./assets/clients/client-07.jpeg";
import client08 from "./assets/clients/client-08.jpeg";
import client09 from "./assets/clients/client-09.jpeg";
import client10 from "./assets/clients/client-10.jpeg";
import client11 from "./assets/clients/client-11.jpeg";
import client12 from "./assets/clients/client-12.jpeg";
import client13 from "./assets/clients/client-13.jpeg";
import client14 from "./assets/clients/client-14.jpeg";
import client15 from "./assets/clients/client-15.jpeg";
import client16 from "./assets/clients/client-16.jpeg";


/* =========================================================
   COMPANY INFORMATION
========================================================= */

export const company = {
  name: "Reliance Electronics",

  shortName: "Reliance",

  tagline: "Technology. Precision. Reliability.",

  description:
    "Reliance Electronics is an Indian manufacturer and supplier of electronic inspection and security equipment.",

  established: "1996",

  address:
    "Nashik, Maharashtra, India",

  email:
    "info@reliance-india.com",

  phone:
    "+91 94239 68889",

  whatsapp:
    "+91 96322 20675",

  certification:
    "ISO 9001:2008 Certified",
};

export const clients = [
  { name: "Client organization", image: client01 },
  { name: "Jammu and Kashmir Police", image: client02 },
  { name: "NHPC Limited", image: client03 },
  { name: "Maharashtra Police", image: client04 },
  { name: "National Fertilizers Limited", image: client05 },
  { name: "Metro Railway Kolkata", image: client06 },
  { name: "New Mangalore Port Authority", image: client07 },
  { name: "Mahindra", image: client08 },
  { name: "Police organization", image: client09 },
  { name: "Lakshadweep Police", image: client10 },
  { name: "Karnataka Power Corporation Limited", image: client11 },
  { name: "Kolkata Police", image: client12 },
  { name: "Keltron", image: client13 },
  { name: "Government organization", image: client14 },
  { name: "IndianOil", image: client15 },
  { name: "HP", image: client16 },
];


/* =========================================================
   PRODUCTS
========================================================= */

export const products = [
  /* -------------------------------------------------------
     1. HAND HELD METAL DETECTOR
  ------------------------------------------------------- */

  {
    id: 1,

    slug: "hand-held-metal-detectors",

    name: "Hand Held Metal Detectors",

    category: "Metal Detection",

    short:
      "Portable metal detection systems designed for reliable security screening and checkpoint applications.",

    description:
      "Hand held metal detectors provide portable and convenient security screening for people, premises and controlled environments.",

    features: [
      "Portable design",
      "High detection sensitivity",
      "Easy operation",
      "Suitable for security checkpoints",
      "Reliable field performance",
    ],

    image: handHeldDetector,
  },


  /* -------------------------------------------------------
     2. DOOR FRAME METAL DETECTOR
  ------------------------------------------------------- */

  {
    id: 2,

    slug: "door-frame-metal-detectors",

    name: "Door Frame Metal Detectors",

    category: "Metal Detection",

    short:
      "Walk-through security screening systems designed for entrances, checkpoints and controlled areas.",

    description:
      "Door frame metal detectors are designed to provide efficient walk-through screening at entrances and security checkpoints.",

    features: [
      "Walk-through screening",
      "Multiple detection zones",
      "High detection capability",
      "Suitable for high-traffic areas",
      "Simple operation",
    ],

    image: doorFrameDetector,
  },


  /* -------------------------------------------------------
     3. DEEP SEARCH METAL DETECTOR
  ------------------------------------------------------- */

  {
    id: 3,

    slug: "deep-search-metal-detectors",

    name: "Deep Search Metal Detectors",

    category: "Security Equipment",

    short:
      "Detection equipment designed for applications requiring deeper inspection and search capabilities.",

    description:
      "Deep search metal detectors are designed for specialized security applications where detection beyond conventional surface-level screening is required.",

    features: [
      "Deep-search capability",
      "Specialized detection",
      "Portable operation",
      "Security-focused design",
      "Field-ready construction",
    ],

    image: deepSearchDetector,
  },


  /* -------------------------------------------------------
     4. UNDER VEHICLE SEARCH MIRROR
  ------------------------------------------------------- */

  {
    id: 4,

    slug: "under-vehicle-search-mirrors",

    name: "Under Vehicle Search Mirrors",

    category: "Vehicle Security",

    short:
      "Vehicle inspection equipment designed to help security personnel inspect areas underneath vehicles.",

    description:
      "Under vehicle search mirrors provide security personnel with a practical method of visually inspecting areas underneath vehicles.",

    features: [
      "Portable inspection",
      "Wide viewing area",
      "Easy handling",
      "Vehicle security applications",
      "Durable construction",
    ],

    image: underVehicleMirror,
  },


  /* -------------------------------------------------------
     5. LETTER BOMB DETECTOR
  ------------------------------------------------------- */

  {
    id: 5,

    slug: "letter-bomb-detectors",

    name: "Letter Bomb Detectors",

    category: "Security Equipment",

    short:
      "Specialized inspection equipment designed for security screening of suspicious letters and packages.",

    description:
      "Letter bomb detection equipment is designed to support security personnel when inspecting suspicious letters, parcels and packages.",

    features: [
      "Specialized inspection",
      "Security screening",
      "Package inspection",
      "Portable application",
      "Practical field deployment",
    ],

    image: letterBombDetector,
  },


  /* -------------------------------------------------------
     6. SECURITY INSPECTION SYSTEM
  ------------------------------------------------------- */

  {
    id: 6,

    slug: "security-inspection-systems",

    name: "Security Inspection Systems",

    category: "Security Solutions",

    short:
      "Integrated security inspection solutions for organizations requiring dependable detection and screening.",

    description:
      "Security inspection systems combine detection technologies and practical screening solutions for a variety of security environments.",

    features: [
      "Integrated inspection",
      "Security-focused design",
      "Reliable operation",
      "Multiple application areas",
      "Professional deployment",
    ],

    image: securityInspectionSystem,
  },
];


/* =========================================================
   BENEFITS

   App.js expects every benefit in this format:

   [number, title, description]
========================================================= */

export const benefits = [
  [
    "01",

    "Industry Experience",

    "Years of experience in security detection and inspection technologies for practical field applications.",
  ],

  [
    "02",

    "Reliable Technology",

    "Solutions designed with reliability, accuracy and consistent performance in mind.",
  ],

  [
    "03",

    "Customer Focus",

    "Technology and support designed around practical customer requirements and security applications.",
  ],

  [
    "04",

    "Pan-India Support",

    "Serving customers across India with equipment, technical support and service capabilities.",
  ],
];


/* =========================================================
   LEGACY POSTS

   App.js expects each legacy post to be a string.
========================================================= */

export const legacyPosts = [
  "Technology",

  "Uncategorized",

  "Fresh Red Watermelon",

  "Fresh Yellow Malta",
];