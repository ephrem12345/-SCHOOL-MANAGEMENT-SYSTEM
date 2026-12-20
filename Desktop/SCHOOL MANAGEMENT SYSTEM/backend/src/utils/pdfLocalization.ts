import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type PDFKit from 'pdfkit';
import { normalizeLangCode } from './ethiopianCalendar.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PDF_FONT_REGULAR = 'AMHSMS-Ethiopic-Regular';
export const PDF_FONT_BOLD = 'AMHSMS-Ethiopic-Bold';

function resolveFontFile(filename: string): string | null {
  const candidates = [
    path.resolve(__dirname, '../../assets/fonts', filename),
    path.resolve(__dirname, '../assets/fonts', filename),
    path.resolve(process.cwd(), 'assets/fonts', filename),
    path.resolve(process.cwd(), 'backend/assets/fonts', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Registers local Ebrima TrueType fonts supporting full Ethiopic (U+1200..U+137F) + Latin glyphs
 * inside any PDFKit document without external downloads.
 */
export function configureEthiopicPdfDocument(doc: PDFKit.PDFDocument): {
  regularFont: string;
  boldFont: string;
  ethiopicEmbedded: boolean;
} {
  const regularPath = resolveFontFile('ebrima.ttf');
  const boldPath = resolveFontFile('ebrimabd.ttf');

  if (regularPath) {
    doc.registerFont(PDF_FONT_REGULAR, regularPath);
    doc.registerFont(PDF_FONT_BOLD, boldPath ?? regularPath);
    doc.font(PDF_FONT_REGULAR);
    return {
      regularFont: PDF_FONT_REGULAR,
      boldFont: PDF_FONT_BOLD,
      ethiopicEmbedded: true,
    };
  }

  return {
    regularFont: 'Helvetica',
    boldFont: 'Helvetica-Bold',
    ethiopicEmbedded: false,
  };
}

export interface PdfLabelBundle {
  schoolTitle: string;
  ministrySubtitle: string;
  idCardSubtitle: string;
  certificateTitle: string;
  reportCardTitle: string;
  feeReceiptTitle: string;
  execReportPrefix: string;
  socReportTitle: string;
  academicYear: string;
  term: string;
  version: string;
  studentLabel: string;
  studentIdLabel: string;
  gradeSectionLabel: string;
  avgScoreLabel: string;
  classRankLabel: string;
  attendanceLabel: string;
  conductLabel: string;
  subjectBreakdown: string;
  homeroomComment: string;
  directorNote: string;
  verificationCode: string;
  generatedLabel: string;
  authorizedBy: string;
  receiptNo: string;
  invoiceNo: string;
  amountPaid: string;
  paymentChannel: string;
  txReference: string;
  issuedLabel: string;
  guardianLabel: string;
  emergencyPhoneLabel: string;
  gradePerfSection: string;
  deptPerfSection: string;
  certBodyPrefix: string;
  certEnrollmentStatus: string;
  certGpa: string;
  certAttendance: string;
  certConduct: string;
  registrarSeal: string;
  socExecPosture: string;
  socRecentIncidents: string;
  socObservableEvents: string;
}

const PDF_LABELS: Record<string, PdfLabelBundle> = {
  en: {
    schoolTitle: 'AYKEL MESENADO HIGH SCHOOL',
    ministrySubtitle: 'Ministry of Education Secondary Registry — Aykel, Ethiopia',
    idCardSubtitle: 'Official Student Identification Card (AMHS-ET-01)',
    certificateTitle: 'OFFICIAL ENROLLMENT & ACADEMIC CLEARANCE CERTIFICATE',
    reportCardTitle: 'AYKEL MESENADO HIGH SCHOOL — OFFICIAL REPORT CARD',
    feeReceiptTitle: 'AYKEL MESENADO HIGH SCHOOL — FEE RECEIPT',
    execReportPrefix: 'Executive Report',
    socReportTitle: 'AMHSMS Cybersecurity & Threat Intelligence Report',
    academicYear: 'Academic Year',
    term: 'Term',
    version: 'Version',
    studentLabel: 'Student Name',
    studentIdLabel: 'Student ID',
    gradeSectionLabel: 'Grade & Section',
    avgScoreLabel: 'Term Average',
    classRankLabel: 'Class Rank',
    attendanceLabel: 'Attendance',
    conductLabel: 'Conduct',
    subjectBreakdown: 'Subject Breakdown',
    homeroomComment: 'Homeroom Comment',
    directorNote: 'Director / Verification Note',
    verificationCode: 'Verification Code',
    generatedLabel: 'Generated',
    authorizedBy: 'Authorized Export By',
    receiptNo: 'Receipt No',
    invoiceNo: 'Invoice',
    amountPaid: 'Amount Paid',
    paymentChannel: 'Payment Channel',
    txReference: 'Transaction Reference',
    issuedLabel: 'Issued',
    guardianLabel: 'Guardian',
    emergencyPhoneLabel: 'Emergency Phone',
    gradePerfSection: '1. Grade Academic Performance',
    deptPerfSection: '2. Department Performance & Budget',
    certBodyPrefix: 'This is to certify officially that',
    certEnrollmentStatus: 'Current Enrollment Status',
    certGpa: 'Recorded Cumulative GPA',
    certAttendance: 'Cumulative Attendance Rate',
    certConduct: 'Conduct Standing',
    registrarSeal: 'Registrar Seal & Director Endorsement',
    socExecPosture: 'Executive Security Posture',
    socRecentIncidents: 'Recent Incidents',
    socObservableEvents: 'Observable Security Events',
  },
  am: {
    schoolTitle: 'አይከል መሰናዶ ሁለተኛ ደረጃ ትምህርት ቤት',
    ministrySubtitle: 'የትምህርት ሚኒስቴር ሁለተኛ ደረጃ መዝገብ ቤት — አይከል፣ ኢትዮጵያ',
    idCardSubtitle: 'ኦፊሴላዊ የተማሪ መታወቂያ ካርድ (AMHS-ET-01)',
    certificateTitle: 'ኦፊሴላዊ የምዝገባ እና የትምህርት ማረጋገጫ ሰርተፊኬት',
    reportCardTitle: 'አይከል መሰናዶ ትምህርት ቤት — ኦፊሴላዊ የውጤት ካርድ',
    feeReceiptTitle: 'አይከል መሰናዶ ትምህርት ቤት — የክፍያ ደረሰኝ',
    execReportPrefix: 'የሥራ አስፈጻሚ ሪፖርት',
    socReportTitle: 'AMHSMS የሳይበር ደህንነት እና የስጋት መረጃ ሪፖርት',
    academicYear: 'የትምህርት ዘመን',
    term: 'ሴሚስተር / ሩብ ዓመት',
    version: 'እትም',
    studentLabel: 'የተማሪ ስም',
    studentIdLabel: 'የተማሪ መለያ',
    gradeSectionLabel: 'ክፍል እና ምድብ',
    avgScoreLabel: 'የሴሚስተር አማካይ',
    classRankLabel: 'የክፍል ደረጃ',
    attendanceLabel: 'መገኘት',
    conductLabel: 'ሥነ ምግባር',
    subjectBreakdown: 'የትምህርት ዓይነቶች ዝርዝር ውጤት',
    homeroomComment: 'የክፍል ኃላፊ አስተያየት',
    directorNote: 'የዳይሬክተር ማረጋገጫ ማስታወሻ',
    verificationCode: 'የማረጋገጫ ኮድ',
    generatedLabel: 'የተዘጋጀበት ጊዜ',
    authorizedBy: 'ፈቃድ የሰጠው ኃላፊ',
    receiptNo: 'የደረሰኝ ቁጥር',
    invoiceNo: 'የክፍያ መጠየቂያ',
    amountPaid: 'የተከፈለው መጠን',
    paymentChannel: 'የክፍያ መንገድ',
    txReference: 'የግብይት መለያ',
    issuedLabel: 'የተሰጠበት ቀን',
    guardianLabel: 'ወላጅ / አሳዳጊ',
    emergencyPhoneLabel: 'የአደጋ ጊዜ ስልክ',
    gradePerfSection: '1. የክፍሎች የትምህርት አፈጻጸም',
    deptPerfSection: '2. የትምህርት ክፍሎች አፈጻጸም እና በጀት',
    certBodyPrefix: 'ይህ የምስክር ወረቀት የሚያረጋግጠው',
    certEnrollmentStatus: 'የአሁኑ የምዝገባ ሁኔታ',
    certGpa: 'አጠቃላይ አማካይ ውጤት',
    certAttendance: 'አጠቃላይ የመገኘት መጠን',
    certConduct: 'የሥነ ምግባር ደረጃ',
    registrarSeal: 'የመዝገብ ቤት ማኅተም እና የዳይሬክተር ፊርማ',
    socExecPosture: 'አጠቃላይ የደህንነት ሁኔታ',
    socRecentIncidents: 'የቅርብ ጊዜ የደህንነት ክስተቶች',
    socObservableEvents: 'የተመዘገቡ የደህንነት እንቅስቃሴዎች',
  },
  om: {
    schoolTitle: 'MANNI BARUMSAA SADARKAA 2FFAA AYKEL MESENADO',
    ministrySubtitle: 'Galmee Sadarkaa 2ffaa Ministeera Barnootaa — Aykel, Itoophiyaa',
    idCardSubtitle: 'Waraqaa Eenyummaa Barataa Seera Qabeessa (AMHS-ET-01)',
    certificateTitle: 'RAGAA GALMEE FI QULQULLINA BARNOOTAA SEERA QABEESSA',
    reportCardTitle: 'MANA BARUMSAA AYKEL MESENADO — KAARDII QABXII',
    feeReceiptTitle: 'MANA BARUMSAA AYKEL MESENADO — NAGAHEE KAFALTII',
    execReportPrefix: 'Gabaasa Hooggansaa',
    socReportTitle: 'Gabaasa Nageenya Saayibarii AMHSMS',
    academicYear: 'Bara Barnootaa',
    term: 'Seemisteera',
    version: 'Fooyya’a',
    studentLabel: 'Maqaa Barataa',
    studentIdLabel: 'Eenyummaa Barataa',
    gradeSectionLabel: 'Kutaa fi Garee',
    avgScoreLabel: 'Giddugaleessa Qabxii',
    classRankLabel: 'Sadarkaa Kutaa',
    attendanceLabel: 'Hirmaannaa',
    conductLabel: 'Amala',
    subjectBreakdown: 'Tarreeffama Qabxii Barnootaa',
    homeroomComment: 'Yaada Barsiisaa Kutaa',
    directorNote: 'Mirkaneessa Daayirektaraa',
    verificationCode: 'Koodii Mirkaneessaa',
    generatedLabel: 'Guyyaa Qophaa’e',
    authorizedBy: 'Kan Hayyame',
    receiptNo: 'Lakk. Nagahee',
    invoiceNo: 'Invooyisii',
    amountPaid: 'Hanga Kafalame',
    paymentChannel: 'Karaa Kafaltii',
    txReference: 'Lakk. Daldalaa',
    issuedLabel: 'Guyyaa Kenname',
    guardianLabel: 'Maatii / Guddiftuu',
    emergencyPhoneLabel: 'Bilbila Hatattamaa',
    gradePerfSection: '1. Raawwii Barnootaa Kutaalee',
    deptPerfSection: '2. Raawwii Muummeewwanii fi Baajata',
    certBodyPrefix: 'Waraqaan kun kan mirkaneessu',
    certEnrollmentStatus: 'Haala Galmee Ammaa',
    certGpa: 'Giddugaleessa Qabxii Waliigalaa',
    certAttendance: 'Hirmaannaa Waliigalaa',
    certConduct: 'Haala Amalaa',
    registrarSeal: 'Chaappaa Galmeessaa fi Mallattoo Daayirektaraa',
    socExecPosture: 'Haala Nageenyaa Waliigalaa',
    socRecentIncidents: 'Taateewwan Nageenyaa Dhihoo',
    socObservableEvents: 'Gochaalee Nageenyaa Galmaa’an',
  },
  ti: {
    schoolTitle: 'ቤት ትምህርቲ ካልኣይ ደረጃ ኣይከል መሰናዶ',
    ministrySubtitle: 'ሚኒስትሪ ትምህርቲ መዝገብ ቤት ካልኣይ ደረጃ — ኣይከል፣ ኢትዮጵያ',
    idCardSubtitle: 'ወግዓዊ መለለዪ ካርድ ተምሃራይ (AMHS-ET-01)',
    certificateTitle: 'ወግዓዊ ምስክር ወረቐት ምዝገባን ትምህርትን',
    reportCardTitle: 'ቤት ትምህርቲ ኣይከል መሰናዶ — ወግዓዊ ካርድ ውጽኢት',
    feeReceiptTitle: 'ቤት ትምህርቲ ኣይከል መሰናዶ — ደረሰኝ ክፍሊት',
    execReportPrefix: 'ጸብጻብ ኣካያዲ ስራሕ',
    socReportTitle: 'ጸብጻብ ድሕነት ሳይበር AMHSMS',
    academicYear: 'ዓመተ ትምህርቲ',
    term: 'ሴሚስተር',
    version: 'ሕታም',
    studentLabel: 'ስም ተምሃራይ',
    studentIdLabel: 'መለለዪ ተምሃራይ',
    gradeSectionLabel: 'ክፍልን ምድብን',
    avgScoreLabel: 'ማእከላይ ውጽኢት',
    classRankLabel: 'ደረጃ ክፍሊ',
    attendanceLabel: 'ተሳትፎ',
    conductLabel: 'ስነ ምግባር',
    subjectBreakdown: 'ዝርዝር ውጽኢት ዓይነታት ትምህርቲ',
    homeroomComment: 'ርኢቶ መምህር ክፍሊ',
    directorNote: 'መረጋገጺ ዳይሬክተር',
    verificationCode: 'ኮድ መረጋገጺ',
    generatedLabel: 'ዝተዳለወሉ ዕለት',
    authorizedBy: 'ዘጽደቐ ሓላፊ',
    receiptNo: 'ቁጽሪ ደረሰኝ',
    invoiceNo: 'ቅብሊት',
    amountPaid: 'ዝተኸፍለ መጠን',
    paymentChannel: 'ኣገባብ ክፍሊት',
    txReference: 'መለለዪ ትራንዛክሽን',
    issuedLabel: 'ዝተዋህበሉ ዕለት',
    guardianLabel: 'ወላዲ / ተሓላቒ',
    emergencyPhoneLabel: 'ስልኪ ህጹጽ እዋን',
    gradePerfSection: '1. ትምህርታዊ ኣፈጻጽማ ክፍልታት',
    deptPerfSection: '2. ኣፈጻጽማ ክፍልታት ትምህርትን ባጀትን',
    certBodyPrefix: 'እዚ ምስክር ወረቐት ብወግዒ የረጋግጽ',
    certEnrollmentStatus: 'ህሉው ኩነታት ምዝገባ',
    certGpa: 'ሓፈሻዊ ማእከላይ ውጽኢት',
    certAttendance: 'ሓፈሻዊ መጠን ምርካብ',
    certConduct: 'ደረጃ ስነ ምግባር',
    registrarSeal: 'ማሕተም መዝገብ ቤትን ፊርማ ዳይሬክተርን',
    socExecPosture: 'ሓፈሻዊ ኩነታት ድሕነት',
    socRecentIncidents: 'ናይ ቀረባ እዋን ክስተታት ድሕነት',
    socObservableEvents: 'ዝተመዝገቡ ምንቅስቓሳት ድሕነት',
  },
  so: {
    schoolTitle: 'DUGSIGA SARE EE AYKEL MESENADO',
    ministrySubtitle: 'Diiwaanka Dugsiyada Sare ee Wasaaradda Waxbarashada — Aykel, Itoobiya',
    idCardSubtitle: 'Kaarka Aqoonsiga Ardayga ee Rasmiga ah (AMHS-ET-01)',
    certificateTitle: 'SHAHAADADA RASMIGA AH EE DIWAANGELINTA & WAXBARASHADA',
    reportCardTitle: 'DUGSIGA AYKEL MESENADO — KAARKA NATIIJADA',
    feeReceiptTitle: 'DUGSIGA AYKEL MESENADO — RASIIDKA LACAG-BIXINTA',
    execReportPrefix: 'Warbixinta Maamulka',
    socReportTitle: 'Warbixinta Amniga Saybarka AMHSMS',
    academicYear: 'Sannad Dugsiyeedka',
    term: 'Simistarka',
    version: 'Nooca',
    studentLabel: 'Magaca Ardayga',
    studentIdLabel: 'Aqoonsiga Ardayga',
    gradeSectionLabel: 'Fasalka & Qaybta',
    avgScoreLabel: 'Celceliska Natiijada',
    classRankLabel: 'Darajada Fasalka',
    attendanceLabel: 'Imaanshaha',
    conductLabel: 'Anshaxa',
    subjectBreakdown: 'Faahfaahinta Maadooyinka',
    homeroomComment: 'Faallada Macallinka Fasalka',
    directorNote: 'Xaqiijinta Agaasimaha',
    verificationCode: 'Koodhka Xaqiijinta',
    generatedLabel: 'La Sameeyay',
    authorizedBy: 'Oggolaaday',
    receiptNo: 'Lambar Rasiid',
    invoiceNo: 'Qaansheeg',
    amountPaid: 'Lacagta La Bixiyay',
    paymentChannel: 'Habka Lacag-bixinta',
    txReference: 'Tixraaca Xawaaladda',
    issuedLabel: 'La Bixiyay',
    guardianLabel: 'Waalidka / Masuulka',
    emergencyPhoneLabel: 'Telefoonka Xaaladda Degdegga ah',
    gradePerfSection: '1. Waxqabadka Waxbarasho ee Fasallada',
    deptPerfSection: '2. Waxqabadka Waaxyaha & Miisaaniyadda',
    certBodyPrefix: 'Tani waxay si rasmi ah u caddaynaysaa',
    certEnrollmentStatus: 'Xaaladda Diiwaangelinta Hadda',
    certGpa: 'Celceliska Guud',
    certAttendance: 'Heerka Imaanshaha Guud',
    certConduct: 'Heerka Anshaxa',
    registrarSeal: 'Shaabadda Diiwaangelinta & Saxiixa Agaasimaha',
    socExecPosture: 'Xaaladda Guud ee Amniga',
    socRecentIncidents: 'Dhacdooyinka Amniga ee Ugu Dambeeyay',
    socObservableEvents: 'Dhaqdhaqaaqyada Amniga ee La Diiwaangeliyay',
  },
};

export function getPdfLabels(lang: string): PdfLabelBundle {
  const code = normalizeLangCode(lang);
  return PDF_LABELS[code] ?? PDF_LABELS.en!;
}
