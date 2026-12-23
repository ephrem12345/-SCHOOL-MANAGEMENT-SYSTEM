import type { Request, Response, NextFunction } from 'express';
import { normalizeLangCode } from './ethiopianCalendar.js';

export type SupportedErrorCode =
  | 'UNAUTHENTICATED'
  | 'SESSION_REVOKED'
  | 'SESSION_EXPIRED'
  | 'SESSION_IDLE_TIMEOUT'
  | 'ACCOUNT_INACTIVE'
  | 'MFA_REQUIRED'
  | 'MFA_ENROLLMENT_REQUIRED'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_MFA_CODE'
  | 'CSRF_ORIGIN_MISMATCH'
  | 'CSRF_INVALID'
  | 'FORBIDDEN'
  | 'STEP_UP_REQUIRED'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INSUFFICIENT_STOCK'
  | 'WORKFLOW_ROLE_FORBIDDEN'
  | 'WORKFLOW_SOD_FORBIDDEN'
  | 'WORKFLOW_RECIPIENT_FORBIDDEN'
  | 'THREAD_ACCESS_FORBIDDEN'
  | 'MESSAGE_SCOPE_FORBIDDEN'
  | 'PARENT_RECIPIENT_FORBIDDEN'
  | 'STUDENT_RECIPIENT_FORBIDDEN'
  | 'STUDENT_SCOPE_FORBIDDEN'
  | 'CLASS_SCOPE_FORBIDDEN'
  | 'RATE_LIMITED'
  | 'DATABASE_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  | 'INVALID_LANGUAGE'
  | 'CANNOT_DISABLE_DEFAULT_LANGUAGE';

const ERROR_CATALOG: Record<string, Record<string, string>> = {
  UNAUTHENTICATED: {
    en: 'Authentication required. Please sign in to continue.',
    am: 'መግባት ያስፈልጋል። እባክዎ ለመቀጠል ይግቡ።',
    om: 'Mirkaneessuun ni barbaachisa. Itti fufuuf maaloo seenaa.',
    ti: 'ምርግጋጽ የድሊ እዩ። ንምቅጻል ብኽብረትኩም እተዉ።',
    so: 'Aqoonsi ayaa loo baahan yahay. Fadlan soo gal si aad u sii wadato.',
    aa: 'Asqassaabe faxximta. Bisoh gexuh cula.',
    sid: 'Buuxisiisa hasiissanno. Suffate eeggo.',
  },
  SESSION_REVOKED: {
    en: 'Session is invalid or revoked.',
    am: 'የመግቢያ ክፍለ ጊዜው ልክ ያልሆነ ወይም የተሰረዘ ነው።',
    om: 'Turtii seenumsaa kun sirrii miti yookaan haqameera.',
    ti: 'ናይ ምእታው ግዜ ዘይሕጋዊ ወይ ዝተሰረዘ እዩ።',
    so: 'Kalfadhigu waa mid aan sax ahayn ama la joojiyay.',
    aa: 'Culimih uddur baye.',
    sid: 'Eeggonni yanna di-garaho woy hoolantino.',
  },
  SESSION_EXPIRED: {
    en: 'Your session expired. Please sign in again.',
    am: 'የመግቢያ ክፍለ ጊዜዎ አልፏል። እባክዎ እንደገና ይግቡ።',
    om: 'Yeroon turtii keessanii xumurameera. Maaloo irra deebi’anii seenaa.',
    ti: 'ግዜ ቆይታኹም ተወዲኡ እዩ። ብኽብረትኩም እንደገና እተዉ።',
    so: 'Kalfadhigaagii wuu dhacay. Fadlan mar kale soo gal.',
    aa: 'Ku uddur gabe. Qagisak cul.',
    sid: 'Eeggonni yanna gobbino. Galagaltine eeggo.',
  },
  SESSION_IDLE_TIMEOUT: {
    en: 'Session timed out due to inactivity.',
    am: 'እንቅስቃሴ ባለመኖሩ ክፍለ ጊዜው አብቅቷል።',
    om: 'Sochii dhabuu irraan kan ka’e yeroon turtii xumurameera.',
    ti: 'ብዘይ ምንቅስቓስ ግዜ ቆይታ ተወዲኡ እዩ።',
    so: 'Kalfadhigu wuu dhamaaday dhaqdhaqaaq la’aan awgeed.',
    aa: 'Angoyyi sinnimih sabbatah uddur gabe.',
    sid: 'Milli yiinokki daafira yannate gobbino.',
  },
  ACCOUNT_INACTIVE: {
    en: 'Your account is locked or inactive.',
    am: 'መለያዎ ተዘግቷል ወይም ንቁ አይደለም።',
    om: 'Herregni keessan cufameera yookaan hojii irra hin jiru.',
    ti: 'ኣካውንትኹም ተዓጽዩ ወይ ንጡፍ ኣይኮነን።',
    so: 'Akoonkaagu waa xiran yahay ama ma shaqaynayo.',
    aa: 'Ku akkaawunti alife.',
    sid: 'Akkaawunteekki cufantino woy looso hoogino.',
  },
  MFA_REQUIRED: {
    en: 'Multi-factor authenticator verification is required.',
    am: 'ባለብዙ ደረጃ የማረጋገጫ ኮድ ያስፈልጋል።',
    om: 'Mirkaneessi dachaa ni barbaachisa.',
    ti: 'ተወሳኺ ናይ MFA መረጋገጺ የድሊ እዩ።',
    so: 'Xaqiijin laba-tallaabo ah ayaa loo baahan yahay.',
    aa: 'MFA diggoysi faxxima.',
    sid: 'Lame-deerricho buuxisiisa hasiissanno.',
  },
  MFA_ENROLLMENT_REQUIRED: {
    en: 'First-time authenticator enrollment is required before portal entry.',
    am: 'ወደ ፖርታሉ ከመግባትዎ በፊት የመጀመሪያ ጊዜ የQR ኮድ ምዝገባ ያስፈልጋል።',
    om: 'Poortaala seenuun dura galmeen MFA yeroo jalqabaa ni barbaachisa.',
    ti: 'ናብ ፖርታል ቅድሚ ምእታው ናይ መጀመርታ MFA ምዝገባ የድሊ እዩ።',
    so: 'Isdiiwaangelinta MFA ee markii ugu horreysay ayaa loo baahan yahay.',
    aa: 'Portal culmak naharat MFA maysattaka faxximta.',
    sid: 'Poortaalete e’ara albaanni umi MFA galcheessa hasiissanno.',
  },
  INVALID_CREDENTIALS: {
    en: 'Invalid username or password.',
    am: 'የተሳሳተ የተጠቃሚ ስም ወይም የይለፍ ቃል ነው።',
    om: 'Maqaan fayyadamaa yookaan jechi iccitii sirrii miti.',
    ti: 'ዘይቅኑዕ ስም ተጠቃሚ ወይ መሕለፊ ቃል እዩ።',
    so: 'Magaca isticmaalaha ama furaha sirta ahi waa khalad.',
    aa: 'Fayyadama migaq hinnay sirri qangara meqe.',
    sid: 'Horonsiraanchu su’mi woy maaxete qaali garimaleeti.',
  },
  INVALID_MFA_CODE: {
    en: 'Invalid or expired 6-digit authenticator code or recovery code.',
    am: 'የተሳሳተ ወይም ጊዜው ያለፈበት የ6 አሃዝ ኮድ ወይም የመልሶ ማግኛ ኮድ ነው።',
    om: 'Koodiin dijiitii 6 yookaan koodiin deebisaa sirrii miti yookaan yeroon isaa darbeera.',
    ti: 'ዘይቅኑዕ ወይ ግዜኡ ዝሓለፎ ናይ 6 ኣሃዝ ኮድ እዩ።',
    so: 'Koodhka 6-da lambar ama koodhka soo kabashadu waa khalad ama wuu dhacay.',
    aa: '6-dijiit kood meqe hinnay uddur kaak gabe.',
    sid: '6-dijiite koode woy qolote koode garimaleeti woy yannase gobbino.',
  },
  CSRF_ORIGIN_MISMATCH: {
    en: 'Security check rejected request origin mismatch.',
    am: 'የደህንነት ፍተሻው የጥያቄውን ምንጭ ስላላረጋገጠ አልተቀበለውም።',
    om: 'Qorannoon nageenyaa madda gaaffii hin mirkaneessine.',
    ti: 'ናይ ድሕነት መርመራ ምንጪ ሕቶ ስለዘይተረጋገጸ ተነጺጉ።',
    so: 'Hubinta amniga ayaa diiday isha codsiga.',
    aa: 'Amni mirqenti qagita cina.',
    sid: 'Keere keeshshu xa’mote buuxo giwino.',
  },
  CSRF_INVALID: {
    en: 'Invalid or missing CSRF security token.',
    am: 'ልክ ያልሆነ ወይም የጎደለ የCSRF የደህንነት ማስመሰያ (Token)።',
    om: 'Mallattoon nageenyaa CSRF sirrii miti yookaan hin jiru.',
    ti: 'ዘይቅኑዕ ወይ ዝጎደለ ናይ CSRF ድሕነት ቶከን።',
    so: 'Calaamadda amniga CSRF way maqan tahay ama waa khalad.',
    aa: 'CSRF amni calaamat baye.',
    sid: 'CSRF keere malaati hoogamino woy garimaleeti.',
  },
  FORBIDDEN: {
    en: 'Forbidden: you do not have permission to access this resource.',
    am: 'የተከለከለ፡ ይህን መረጃ ወይም ተግባር ለማግኘት በቂ ፈቃድ የለዎትም።',
    om: 'Dhorkameera: qabeenya kana argachuuf hayyama gahaa hin qabdan.',
    ti: 'ዝተኸልከለ፡ ነዚ ጸጋ ንምጥቃም እኹል ፍቓድ የብልኩምን።',
    so: 'Waa mamnuuc: ma lihid ogolaansho aad ku gasho kheyraadkan.',
    aa: 'Waasime: ta gexsitih idini mantu.',
    sid: 'Hoolantino: konne uduunna la’’ate fajjo dinohe.',
  },
  STEP_UP_REQUIRED: {
    en: 'Fresh password verification (Step-Up Auth) is required for this sensitive operation.',
    am: 'ለዚህ ጥንቃቄ የሚያስፈልገው ተግባር የይለፍ ቃልዎን እንደገና ማረጋገጥ (Step-Up Auth) ያስፈልጋል።',
    om: 'Hojii barbaachisaa kanaaf mirkaneessi jecha iccitii haarawa ni barbaachisa.',
    ti: 'ነዚ ተነቃፊ ስራሕ እንደገና ምርግጋጽ መሕለፊ ቃል የድሊ እዩ።',
    so: 'Xaqiijin cusub oo furaha sirta ah ayaa loo baahan yahay hawshan xasaasiga ah.',
    aa: 'Ta qaduud taamamah sirri qangara qagisak diggoosa.',
    sid: 'Konne qorophu loosiira haaru maaxete qaale buuxisiisi hasiisanno.',
  },
  VALIDATION_ERROR: {
    en: 'Submitted form data failed validation. Please review highlighted fields.',
    am: 'የገባው መረጃ ትክክል አይደለም። እባክዎ የገቡትን መስኮች ያረጋግጡ።',
    om: 'Odeeffannoon galchitan sirrii miti. Maaloo bakkeewwan mirkaneessaa.',
    ti: 'ዝተላእከ ሓበሬታ ቅኑዕ ኣይኮነን። ብኽብረትኩም ቦታታት ኣረጋግጹ።',
    so: 'Xogta la diray ma ansaxin. Fadlan dib u eeg meelaha la xushay.',
    aa: 'Culussime oyti meqe. Maaloo gexxok cubbus.',
    sid: 'Soyyinoonni mashalaqqe garimaleeti. Eeggo garunni layi.',
  },
  NOT_FOUND: {
    en: 'Requested record or endpoint was not found.',
    am: 'የተጠየቀው መረጃ ወይም አድራሻ አልተገኘም።',
    om: 'Ragaan yookaan teessoon gaafatame hin argamne.',
    ti: 'ዝተሓተተ መዝገብ ወይ ኣድራሻ ኣይተረኽበን።',
    so: 'Diiwaanka ama barta la codsaday lama helin.',
    aa: 'Essere oyti mangeyna.',
    sid: 'Xa’minoonni mashalaqqe di-leellino.',
  },
  CONFLICT: {
    en: 'Request conflicts with current record state.',
    am: 'ጥያቄው አሁን ካለው የመረጃ ሁኔታ ጋር ይጋጫል።',
    om: 'Gaaffichi haala galmee ammaa waliin wal-faallessa.',
    ti: 'ሕቶ ምስ ህሉው ኩነታት መዝገብ ይጋጮ።',
    so: 'Codsigu wuxuu ka hor imaanayaa xaaladda diiwaanka hadda.',
    aa: 'Essere amolli taamimah gexoh luk maysanta.',
    sid: 'Xa’mo xa noo mashalaqqe ledo sumuu yitannokki.',
  },
  INSUFFICIENT_STOCK: {
    en: 'Requested issue quantity exceeds available store stock.',
    am: 'የተጠየቀው መጠን በመጋዘን ካለው ክምችት በላይ ነው።',
    om: 'Baay’inni gaafatame kuusaa mana meeshaa keessa jiru ni caala.',
    ti: 'ዝተሓተተ መጠን ኣብ መኽዘን ካብ ዘሎ ክምችት ይበልጽ።',
    so: 'Tirada la codsaday waxay ka badan tahay kaydka bakhaarka yaalla.',
    aa: 'Essere qadadi bakhaarih udduruk yayse.',
    sid: 'Xa’minoonni bikki kuusate noowiinni rooreeti.',
  },
  WORKFLOW_ROLE_FORBIDDEN: {
    en: 'Your role is not permitted to initiate this inter-portal workflow type.',
    am: 'ሚናዎ ይህን የውስጥ ፖርታል የስራ ሂደት ለመጀመር አልተፈቀደለትም።',
    om: 'Gaheen keessan adeemsa hojii poortaalota gidduu kana jalqabuuf hin hayyamamne.',
    ti: 'ግደኹም ነዚ ናይ መንጎ ፖርታል ስራሕ ክጅምር ኣይተፈቐደሉን።',
    so: 'Doorkaaga looma ogola inuu bilaabo noocan shaqo ee boggaga u dhexeeya.',
    aa: 'Ku gexsi ta poortaalaata taamama qimmisuh idini mali.',
    sid: 'Qeechiikki konne poortaalete looso hanafate fajjantinokki.',
  },
  WORKFLOW_SOD_FORBIDDEN: {
    en: 'Separation of duties prohibits deciding your own workflow submission.',
    am: 'የስራ ክፍፍል ደንብ የራስዎን ጥያቄ እንዲያጸድቁ አይፈቅድም።',
    om: 'Qajeelfamni qoodinsa hojii dhimma ofii keessanii akka murteessitan hin hayyamu.',
    ti: 'ምክፍፋል ስራሕ ናይ ባዕልኹም ሕቶ ንምውሳን ኣይፈቅድን።',
    so: 'Kala soocida waajibaadka ma ogola inaad go’aan ka gaarto codsigaaga.',
    aa: 'Taama kurruqti ku isih essero meklaamah idini macalta.',
    sid: 'Loosu babbaxxino uminke xa’mo murate di-fajjanno.',
  },
  WORKFLOW_RECIPIENT_FORBIDDEN: {
    en: 'You are not authorized to respond to a workflow assigned to another portal or user.',
    am: 'ለሌላ ፖርታል ወይም ተጠቃሚ የተላከውን የስራ ሂደት ለመመለስ ፈቃድ የለዎትም።',
    om: 'Adeemsa hojii poortaala yookaan fayyadamaa biraaf ergame deebisuuf hayyama hin qabdan.',
    ti: 'ናብ ካልእ ፖርታል ወይ ተጠቃሚ ዝተላእከ ስራሕ ንምምላስ ፍቓድ የብልኩምን።',
    so: 'Looma ogola inaad ka jawaabto shaqo loo diray bog ama isticmaale kale.',
    aa: 'Aki poortaal hinnay fayyadamaah rubsime taamaama gacsisuh idini mantu.',
    sid: 'Wole poortaalera woy horonsiraanchira soyinoonni loosira dawaro qolate fajjo dinohe.',
  },
  THREAD_ACCESS_FORBIDDEN: {
    en: 'You are not a participant in this conversation thread.',
    am: 'የዚህ የመልዕክት ውይይት ተሳታፊ አይደሉም።',
    om: 'Marii ergaa kana keessatti hirmaataa miti.',
    ti: 'ናይዚ መልእኽቲ ዘተ ተሳታፊ ኣይኮንኩምን።',
    so: 'Kama mid tihid ka qaybgalayaasha wadahadalkan.',
    aa: 'Ta farmo walalih geyto makkino.',
    sid: 'Konne sokko hasaawira beeqqaanchoho di-ikkitino.',
  },
  MESSAGE_SCOPE_FORBIDDEN: {
    en: 'You are not authorized to message this recipient.',
    am: 'ለዚህ ተቀባይ መልዕክት ለመላክ ፈቃድ የለዎትም።',
    om: 'Fudhataa kanaaf ergaa erguuf hayyama hin qabdan.',
    ti: 'ነዚ ተቐባሊ መልእኽቲ ንምልኣኽ ፍቓድ የብልኩምን።',
    so: 'Looma ogola inaad fariin u dirto qofkan.',
    aa: 'Ta gexoh farmo rubsuh idini mantu.',
    sid: 'Konne adhaancho sokko soyate fajjo dinohe.',
  },
  PARENT_RECIPIENT_FORBIDDEN: {
    en: 'Parents may only message teachers or school administration.',
    am: 'ወላጆች ለመምህራን ወይም ለትምህርት ቤት አስተዳደር ብቻ መልዕክት መላክ ይችላሉ።',
    om: 'Maatiin barsiisota yookaan bulchiinsa mana barumsaa qofaaf ergaa erguu danda’u.',
    ti: 'ወለዲ ንመምህራን ወይ ምምሕዳር ቤት ትምህርቲ ጥራይ መልእኽቲ ክልእኩ ይኽእሉ።',
    so: 'Waalidiintu waxay fariin u diri karaan macallimiinta ama maamulka dugsiga oo keliya.',
    aa: 'Xalaayti barsenit hinnay madrasa miraacisoh dabbaah farmo rubsuh duuda.',
    sid: 'Annuwu rosiisaanote woy rosu mini gashshootira calla sokko soyate dandiinanni.',
  },
  STUDENT_RECIPIENT_FORBIDDEN: {
    en: 'Students may only message assigned teachers or authorized support staff.',
    am: 'ተማሪዎች ለተመደቡላቸው መምህራን ወይም ለተፈቀደላቸው የድጋፍ ሰራተኞች ብቻ መልዕክት መላክ ይችላሉ።',
    om: 'Barattoonni barsiisota isaanii yookaan hojjettoota deeggarsaa hayyamaman qofaaf ergaa erguu danda’u.',
    ti: 'ተምሃሮ ንዝተመደቡሎም መምህራን ወይ ዝተፈቐደሎም ሰራሕተኛታት ደገፍ ጥራይ መልእኽቲ ክልእኩ ይኽእሉ።',
    so: 'Ardaydu waxay fariin u diri karaan macallimiintooda ama shaqaalaha taageerada ee la ogol yahay oo keliya.',
    aa: 'Barteyniit keenih doorime barsenit hinnay cato taama abenit dabbaah farmo rubsuh duuda.',
    sid: 'Rosaano uminsara gannoonni rosiisaanora woy fajjinoonni kaa’lote loosaasineera calla sokko soyate dandiitanno.',
  },
  STUDENT_SCOPE_FORBIDDEN: {
    en: 'You are not authorized to access messages linked to this student record.',
    am: 'ከዚህ ተማሪ መረጃ ጋር የተያያዙ መልዕክቶችን ለማግኘት ፈቃድ የለዎትም።',
    om: 'Ergaawwan galmee barataa kanaa waliin walqabatan argachuuf hayyama hin qabdan.',
    ti: 'ምስ መዝገብ እዚ ተምሃራይ ዝተኣሳሰሩ መልእኽትታት ንምርኣይ ፍቓድ የብልኩምን።',
    so: 'Looma ogola inaad aragto fariimaha ku xiran diiwaanka ardaygan.',
    aa: 'Ta barteynah oytih luk geytima farmooita geyuh idini mantu.',
    sid: 'Konne rosaanchi mashalaqqe ledo amaxamino sokko la’’ate fajjo dinohe.',
  },
  CLASS_SCOPE_FORBIDDEN: {
    en: 'Access restricted to your assigned classes, subjects, or linked students.',
    am: 'መዳረሻ ለተመደቡልዎ ክፍሎች፣ ትምህርቶች ወይም ተማሪዎች ብቻ የተገደበ ነው።',
    om: 'Argamni kun dareewwan, barnoota yookaan barattoota isiniif ramadaman qofaaf daangeffameera.',
    ti: 'ምእታው ንዝተመደቡልኩም ክፍልታት፣ ትምህርትታት ወይ ተምሃሮ ጥራይ ዝተገደበ እዩ።',
    so: 'Gelitaanku wuxuu ku kooban yahay fasallada, maadooyinka, ama ardayda laguu xilsaaray oo keliya.',
    aa: 'Gexsit ku kutbe, baritto hinnay barteyniit dabbaah waasime.',
    sid: 'Eeggo atira gannoonni kifillera, rosu gariranna rosaanora calla gambisantino.',
  },
  RATE_LIMITED: {
    en: 'Too many requests. Please wait briefly before retrying.',
    am: 'በጣም ብዙ ጥያቄዎች ተልከዋል። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ።',
    om: 'Gaaffilee baay’ee ergeera. Maaloo xiqqoo eegaa irra deebi’aa yaalaa.',
    ti: 'ብዙሕ ሕቶታት ተላኢኾም። ብኽብረትኩም ቁሩብ ተጸቢኹም ፈትኑ።',
    so: 'Codsiyo badan baa la diray. Fadlan wax yar sug ka hor intaadan isku dayin mar kale.',
    aa: 'Mango essero. Bisoh maqaruuk ullaal.',
    sid: 'Lowo xa’mo soyyinoonni. Shiima yanna agadhe galagaltine wo’naali.',
  },
  INTERNAL_ERROR: {
    en: 'Internal server error.',
    am: 'ውስጣዊ የሰርቨር ስህተት ተከስቷል።',
    om: 'Dogoggora keessoo sarvarii uumameera.',
    ti: 'ውሽጣዊ ናይ ሰርቨር ጌጋ ኣጋጢሙ።',
    so: 'Cilad gudaha ah oo adeegaha ku timid.',
    aa: 'Sarvar adda baye.',
    sid: 'Giddoote sarverete soorro ikkino.',
  },
  INVALID_LANGUAGE: {
    en: 'Selected language is invalid or disabled by administration.',
    am: 'የተመረጠው ቋንቋ ትክክል አይደለም ወይም በአስተዳዳሪው ታግዷል።',
    om: 'Afaan filatame sirrii miti yookaan bulchiinsaan cufameera.',
    ti: 'ዝተመርጸ ቋንቋ ቅኑዕ ኣይኮነን ወይ ብምምሕዳር ተዓጽዩ።',
    so: 'Luuqadda la doortay ma aha mid sax ah ama maamulka ayaa xiray.',
    aa: 'Doorime afi meqe hinnay alifime.',
    sid: 'Doorantino afi garimaleeti woy gashshaanchu hoolino.',
  },
  CANNOT_DISABLE_DEFAULT_LANGUAGE: {
    en: 'Cannot disable the active default language or core English fallback.',
    am: 'አሁን ያለውን ነባሪ ቋንቋ ወይም መሰረታዊ የእንግሊዝኛ ቋንቋ መዝጋት አይቻልም።',
    om: 'Afaan idilee hojii irra jiru yookaan Ingliffa bu’uuraa cufuun hin danda’amu.',
    ti: 'ነቲ ንጡፍ ቀዳማይ ቋንቋ ወይ መሰረታዊ እንግሊዝኛ ምዕጻው ኣይከኣልን።',
    so: 'Lama joojin karo luuqadda caadiga ah ama luuqadda Ingiriisiga ee asaasiga ah.',
    aa: 'Naba afi hinnay Ingilizih afi alifamtu madudda.',
    sid: 'Looso aana noo afa woy Ingilizete afa hoolate di-dandiinanni.',
  },
};

export function resolveRequestLang(req: Request): string {
  const qLang = typeof req.query?.lang === 'string' ? req.query.lang : undefined;
  if (qLang) return normalizeLangCode(qLang);

  const headerLang = req.headers?.['x-amhsms-lang'];
  if (typeof headerLang === 'string' && headerLang.trim()) {
    return normalizeLangCode(headerLang);
  }

  if (req.auth?.preferredLanguage) {
    return normalizeLangCode(req.auth.preferredLanguage);
  }

  const acceptLang = req.headers?.['accept-language'];
  if (typeof acceptLang === 'string' && acceptLang.trim()) {
    return normalizeLangCode(acceptLang);
  }

  return 'en';
}

export function inferErrorCode(statusCode: number, rawCode?: unknown, rawError?: unknown): string {
  if (typeof rawCode === 'string' && rawCode.trim()) return rawCode.trim().toUpperCase();
  const msg = typeof rawError === 'string' ? rawError.toLowerCase() : '';
  if (msg.includes('csrf')) return 'CSRF_INVALID';
  if (msg.includes('step-up')) return 'STEP_UP_REQUIRED';
  if (msg.includes('mfa')) return 'INVALID_MFA_CODE';
  if (msg.includes('password') || msg.includes('credentials')) return 'INVALID_CREDENTIALS';
  if (msg.includes('stock')) return 'INSUFFICIENT_STOCK';
  if (statusCode === 401) return 'UNAUTHENTICATED';
  if (statusCode === 403) return 'FORBIDDEN';
  if (statusCode === 404) return 'NOT_FOUND';
  if (statusCode === 409) return 'CONFLICT';
  if (statusCode === 428) return 'STEP_UP_REQUIRED';
  if (statusCode === 429) return 'RATE_LIMITED';
  if (statusCode >= 500) return 'INTERNAL_ERROR';
  return 'VALIDATION_ERROR';
}

export function getLocalizedErrorMessage(
  code: string,
  lang: string,
  englishFallback?: string
): string {
  const normalized = normalizeLangCode(lang);
  const entry = ERROR_CATALOG[code];
  if (entry) {
    return entry[normalized] ?? entry.en ?? englishFallback ?? code;
  }
  return englishFallback ?? code;
}

/**
 * Wraps res.json cleanly so any >=400 JSON error response carries a stable machine `code`,
 * preserves English payloads untouched for `lang === 'en'`, and localizes `error` for
 * `am`, `om`, `ti`, `so`, `aa`, `sid` (or fallback) when requested via `?lang=`, header, or user profile.
 */
export function createResponseLocalizerMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (
        res.statusCode >= 400 &&
        body &&
        typeof body === 'object' &&
        !Array.isArray(body) &&
        'error' in body
      ) {
        const record = { ...(body as Record<string, unknown>) };
        const lang = resolveRequestLang(req);
        const code = inferErrorCode(res.statusCode, record.code, record.error);
        const originalEnglish =
          typeof record.error === 'string' ? record.error : 'Request failed';
        record.code = code;
        record.language = lang;
        if (lang !== 'en') {
          record.errorEn = originalEnglish;
          record.error = getLocalizedErrorMessage(code, lang, originalEnglish);
        }
        return origJson(record);
      }
      return origJson(body);
    }) as typeof res.json;
    next();
  };
}
