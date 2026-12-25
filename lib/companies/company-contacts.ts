/**
 * Per-company contact lists imported from spreadsheets
 * (scripts/import-company-contacts-xlsx.mjs → data/company-contacts/<domain>.json).
 *
 * A company with a list here gets the full People table on its exhibitor
 * profile; every other company keeps the single directory-contact card. Lists
 * are keyed by bare domain because that is unique, where a trading name is not.
 *
 * Pure module — no database — so tests can import it directly.
 */
import acebott from "@/data/company-contacts/acebott.com.json";
import acer from "@/data/company-contacts/acer.com.json";
import actionMats from "@/data/company-contacts/actionmats.co.uk.json";
import activeFloor from "@/data/company-contacts/activefloor.com.json";
import agLockdown from "@/data/company-contacts/aglockdown.com.json";
import aiTutoring from "@/data/company-contacts/aitutoring.me.json";
import abStudios from "@/data/company-contacts/abstudios.com.json";
import fourMatrix from "@/data/company-contacts/4matrixcloud.com.json";
import airia from "@/data/company-contacts/airia.com.json";
import albion from "@/data/company-contacts/albion.co.uk.json";
import anton from "@/data/company-contacts/anton.app.json";
import aqa from "@/data/company-contacts/aqa.org.uk.json";
import aresline from "@/data/company-contacts/aresline.com.json";
import aspiraCloud from "@/data/company-contacts/aspiracloud.com.json";
import audiebant from "@/data/company-contacts/audiebant.co.uk.json";
import avocor from "@/data/company-contacts/avocor.com.json";
import benMaker from "@/data/company-contacts/benmaker.com.json";
import blocksi from "@/data/company-contacts/blocksi.net.json";
import briskTeaching from "@/data/company-contacts/briskteaching.com.json";
import bromcom from "@/data/company-contacts/bromcom.com.json";
import cardExchange from "@/data/company-contacts/cardexchangeid.com.json";
import carolina from "@/data/company-contacts/carolina.com.json";
import clarion from "@/data/company-contacts/clarioncomms.com.json";
import classDojo from "@/data/company-contacts/classdojo.com.json";
import classera from "@/data/company-contacts/classera.com.json";
import classLink from "@/data/company-contacts/classlink.com.json";
import classroomscreen from "@/data/company-contacts/classroomscreen.com.json";
import clever from "@/data/company-contacts/clever.com.json";
import cloudDesignBox from "@/data/company-contacts/clouddesignbox.co.uk.json";
import codeMonkey from "@/data/company-contacts/codemonkey.com.json";
import cosafe from "@/data/company-contacts/cosafe.com.json";
import compro from "@/data/company-contacts/comprotechnologies.com.json";
import cpoms from "@/data/company-contacts/cpoms.co.uk.json";
import crbCunninghams from "@/data/company-contacts/crbcunninghams.co.uk.json";
import crickSoftware from "@/data/company-contacts/cricksoft.com.json";
import dataHarvest from "@/data/company-contacts/data-harvest.co.uk.json";
import deesha from "@/data/company-contacts/deesha.ai.json";
import dily from "@/data/company-contacts/dilyclass.com.json";
import docex from "@/data/company-contacts/docex360.co.uk.json";
import edpuzzle from "@/data/company-contacts/edpuzzle.com.json";
import eduSofx from "@/data/company-contacts/edusofx.com.json";
// 2026-11-22 batch of 18 (owner's order).
import eduflix from "@/data/company-contacts/eduflix.com.json";
import eduTechGlobal from "@/data/company-contacts/edutech.global.json";
import epson from "@/data/company-contacts/epson.co.uk.json";
import eset from "@/data/company-contacts/eset.com.json";
import everybodyCounts from "@/data/company-contacts/everybodycounts.org.uk.json";
import fortinet from "@/data/company-contacts/fortinet.com.json";
import gecko from "@/data/company-contacts/geckoengage.com.json";
import globisens from "@/data/company-contacts/globisens.net.json";
import etapa from "@/data/company-contacts/etapa.com.br.json";
import hp from "@/data/company-contacts/hp.com.json";
import hyett from "@/data/company-contacts/hyetteducation.com.json";
import iScreamMedia from "@/data/company-contacts/i-screammedia.com.json";
import ictDirect from "@/data/company-contacts/ict-direct.co.uk.json";
import indivitech from "@/data/company-contacts/indivi.tech.json";
import indota from "@/data/company-contacts/indota.com.json";
import infento from "@/data/company-contacts/infento.com.json";
import intel from "@/data/company-contacts/intel.com.json";
import interactive365 from "@/data/company-contacts/interactive365.co.uk.json";
// 2026-11-23 batch of 26 (owner's order).
import irisEducation from "@/data/company-contacts/iris.co.uk.json";
import ixl from "@/data/company-contacts/ixl.com.json";
import jamf from "@/data/company-contacts/jamf.com.json";
import jpik from "@/data/company-contacts/jpik.com.json";
import kahoot from "@/data/company-contacts/kahoot.com.json";
import kami from "@/data/company-contacts/kamiapp.com.json";
import kidsCover from "@/data/company-contacts/kidscover.eu.json";
import lapSafe from "@/data/company-contacts/lapsafe.com.json";
import lightspeed from "@/data/company-contacts/lightspeedsystems.com.json";
import littleGreenButton from "@/data/company-contacts/littlegreenbutton.com.json";
import locker from "@/data/company-contacts/locker.co.uk.json";
import locknCharge from "@/data/company-contacts/lockncharge.com.json";
import logiBrothers from "@/data/company-contacts/logibros.com.json";
import loudwater from "@/data/company-contacts/loudwater.io.json";
import lynxNetworks from "@/data/company-contacts/lynxnetworks.co.uk.json";
import lyreco from "@/data/company-contacts/why.lyreco.com.json";
import madlen from "@/data/company-contacts/madlen.io.json";
import markus from "@/data/company-contacts/markus.tech.json";
import mooka from "@/data/company-contacts/mooka.ie.json";
import mozaik from "@/data/company-contacts/mozaweb.com.json";
import mps from "@/data/company-contacts/mpsuk.net.json";
import mrsWordsmith from "@/data/company-contacts/mrswordsmith.com.json";
import netCtrl from "@/data/company-contacts/net-ctrl.co.uk.json";
import netSupport from "@/data/company-contacts/netsupportsoftware.com.json";
import netsweeper from "@/data/company-contacts/netsweeper.com.json";
import nutKase from "@/data/company-contacts/nutkase.json";
// 2026-11-23 six companies split from All_6_Companies_Contacts.csv (--only-company each).
import okulyo from "@/data/company-contacts/okulyo.com.json";
import omadaTpLink from "@/data/company-contacts/tp-link.com.json";
import openLms from "@/data/company-contacts/openlms.net.json";
import padlet from "@/data/company-contacts/padlet.com.json";
import paperly from "@/data/company-contacts/paperly.education.json";
import parentPay from "@/data/company-contacts/parentpay.com.json";
// 2026-11-23 from all8companies.csv (--only-company each). "Prowise Solutions Inc" rows
// NOT imported: a US/Indian IT-staffing firm, not the Prowise (prowise.com) exhibitor.
import pearltrees from "@/data/company-contacts/pearltrees.com.json";
import phlowAcademy from "@/data/company-contacts/phlow.academy.json";
import phoneLocker from "@/data/company-contacts/phonelocker.com.json";
import redboxVr from "@/data/company-contacts/redboxvr.com.json";
import revoducate from "@/data/company-contacts/revoducate.matrixlms.com.json";
// 2026-11-24 from company_contacts.xlsx (--only-company each). "Purple" rows NOT imported
// (Purple Innovation, US mattress retailer — not the Purple WiFi exhibitor). PWD Supplies kept
// to its 23 UK rows; 42 government Public Works Department ("PWD") rows excluded.
import pasco from "@/data/company-contacts/pasco.com.json";
import pwdSupplies from "@/data/company-contacts/pwdsupplies.co.uk.json";
import robopack from "@/data/company-contacts/robopack.com.json";
import schoolAi from "@/data/company-contacts/schoolai.com.json";
import schoolBusNet from "@/data/company-contacts/schoolbusnet.eu.json";
import schoolsBroadband from "@/data/company-contacts/schoolsbroadband.co.uk.json";
import screenBeam from "@/data/company-contacts/screenbeam.com.json";
// 2026-11-24 from new_contacts_only.xlsx (--only-company each; Securly also
// --keep-blank-company for Portia Hines, whose row has Company "-" amid Securly rows).
import securly from "@/data/company-contacts/securly.com.json";
import seesaw from "@/data/company-contacts/seesaw.com.json";
import sendient from "@/data/company-contacts/sendient.ai.json";
import signInApp from "@/data/company-contacts/signinapp.com.json";
import simplyhealth from "@/data/company-contacts/simplyhealth.json";
import skolaris from "@/data/company-contacts/skolaris.net.json";
import skolon from "@/data/company-contacts/skolon.com.json";
import surpass from "@/data/company-contacts/surpass.com.json";
import switch4Schools from "@/data/company-contacts/switch4schools.com.au.json";
import switchshop from "@/data/company-contacts/switchshop.co.uk.json";
// 2026-11-24 from Teachers_Talk_Radio_TET_Education_Space_Toddle_TOP_Marks_Contacts.xlsx.
// TET kept to its 43 UK rows; "TOP Marks" rows (window cleaner, electrician…) NOT imported.
import teachersTalkRadio from "@/data/company-contacts/teacherstalkradio.json";
import tet from "@/data/company-contacts/tet.co.uk.json";
import educationSpace from "@/data/company-contacts/theeducationspace.co.uk.json";
import toddle from "@/data/company-contacts/toddleapp.com.json";
// 2026-11-25 from Company_People_Contacts.xlsx (--only-company each). TTS and WIRIS pruned of
// unrelated overseas rows. TOPIQ's requested number (+1-800-874-6253) is Trimble's BETT phone —
// not applied pending the owner's confirmation.
import topiq from "@/data/company-contacts/topiq.json";
import trimble from "@/data/company-contacts/sketchup.trimble.com.json";
import truScholar from "@/data/company-contacts/truscholar.io.json";
import tts from "@/data/company-contacts/tts-group.co.uk.json";
import ubiquiti from "@/data/company-contacts/ui.com.json";
import vapeGuardian from "@/data/company-contacts/vapeguardian.com.json";
import venturEd from "@/data/company-contacts/venturedsolutions.com.json";
import verkada from "@/data/company-contacts/verkada.com.json";
import veryPc from "@/data/company-contacts/very-pc.co.uk.json";
import wiris from "@/data/company-contacts/wiris.com.json";
// 2026-11-25 from ZAGG_Zioxi_Contacts.xlsx (--only-company each; Zioxi minus one Egypt outlier).
import zagg from "@/data/company-contacts/zagg.com.json";
import zioxi from "@/data/company-contacts/zioxi.com.json";
// 2026-12-03 Aestetica Napoli exhibitors from contacts_all_companies.xlsx (no websites → name match).
// 2026-12-03 (owner's follow-up): all 109 rows imported, incl. Alfa Medical (linked to the Aestetica
// record by exhibitor id), Alma Academy, and Beauty Services (linked by id to Aestetica "Beauty Service").
import manMade1821 from "@/data/company-contacts/1821manmade.json";
import aestheticSystems from "@/data/company-contacts/aestheticsystems.json";
import biotecItalia from "@/data/company-contacts/biotecitalia.json";
import alfaMedicalAestetica from "@/data/company-contacts/alfamedical-aestetica.json";
import almaAcademy from "@/data/company-contacts/almaacademy.json";
import beautyServices from "@/data/company-contacts/beautyservices.json";
// 2026-12-03 contacts_added_to_excel.xlsx — ADF Congrès Paris 2026 dental exhibitors.
import dental3dStore from "@/data/company-contacts/3ddentalstore.fr.json";
import dental3dcelo from "@/data/company-contacts/3dcelo.com.json";
import dental3mcConcept from "@/data/company-contacts/3mc-concept.fr.json";
import dental3shape from "@/data/company-contacts/3shape.com.json";
import dentalAdec from "@/data/company-contacts/a-dec.fr.json";
import dentalActeon from "@/data/company-contacts/acteon-adf.json";
// 2026-12-05 Prospeo_Company_Contacts_Ready.xlsx — Advanced Engineering Belgium (Ghent 2027)
// exhibitors, written by scripts/import-exhibitor-contacts-workbook.mjs with
// scripts/contact-imports/advanced-engineering-belgium-2027.json. Linked by exhibitor id
// (EXHIBITOR_ID_FALLBACKS), so 4C (also at METSTRADE, same domain) and Eurocircuits
// (also at Elektronikmässan) get these lists on this show only.
import aeb4cccc from "@/data/company-contacts/4cccc-aeb.json";
import aeb7c7 from "@/data/company-contacts/7c7engineering-aeb.json";
import aebAlcom from "@/data/company-contacts/alcom-electronics-aeb.json";
import aebBrabant from "@/data/company-contacts/brabant-engineering-aeb.json";
import aebComdes from "@/data/company-contacts/comdes-aeb.json";
import aebDemcon from "@/data/company-contacts/demcon-aeb.json";
import aebEbv from "@/data/company-contacts/ebv-elektronik-aeb.json";
import aebEurocircuits from "@/data/company-contacts/eurocircuits-aeb.json";
import aebGroupSsl from "@/data/company-contacts/group-ssl-europe-aeb.json";
import aebInnomatix from "@/data/company-contacts/innomatix-aeb.json";
import aebInvisto from "@/data/company-contacts/invisto-aeb.json";
import aebIsatronick from "@/data/company-contacts/isatronick-aeb.json";
// 2026-12-05 KUK_NCAB_Contacts.xlsx — nine more Advanced Engineering Belgium exhibitors
// (mapping: scripts/contact-imports/advanced-engineering-belgium-2027-kuk-ncab.json).
// Linked by exhibitor id: KUK Coils, Phoenix Contact, Rutronik, NCAB and VIRO also exhibit
// at other shows, which keep their own (empty) People tabs.
import aebKuk from "@/data/company-contacts/kuk-coils-aeb.json";
import aebNcab from "@/data/company-contacts/ncab-benelux-aeb.json";
import aebNinix from "@/data/company-contacts/ninix-aeb.json";
import aebPhoenix from "@/data/company-contacts/phoenix-contact-aeb.json";
import aebPilipili from "@/data/company-contacts/pilipili-aeb.json";
import aebRutronik from "@/data/company-contacts/rutronik-aeb.json";
import aebSmans from "@/data/company-contacts/smans-aeb.json";
import aebVink from "@/data/company-contacts/vink-aeb.json";
import aebViro from "@/data/company-contacts/viro-aeb.json";
// 2026-12-05 Adeka_Corporation_Contacts.xlsx — "ADEKA CORPORATION" at Adhesion & Bonding Expo
// Tokyo 2026 only (by exhibitor id; the ADEKA Europe/Polymer records at other shows are untouched).
import adekaAbTokyo from "@/data/company-contacts/adeka-abtokyo.json";
import communityPlaythings from "@/data/company-contacts/communityplaythings.co.uk.json";

export type CompanyContact = {
  fullName: string;
  company: string | null;
  jobTitle: string | null;
  email: string | null;
  mobile: string | null;
  country: string | null;
  personLinkedInUrl: string | null;
  companyLinkedInUrl: string | null;
  /** Telegram / messaging link, only when a source actually provides one. */
  messagingUrl?: string | null;
  /**
   * Provider-reported availability when the value itself was not revealed
   * (Prospeo: VERIFIED / UNAVAILABLE). Lets the table say "Not revealed"
   * instead of "-" for a verified email or mobile that exists but is not shown.
   */
  emailStatus?: string | null;
  mobileStatus?: string | null;
};

/**
 * A CompanyContact as it crosses the wire: `email` passed through
 * ContactRevealService.protector, and any `mailto:` messagingUrl dropped (it
 * would carry the address) — the client rebuilds it once the email is revealed.
 */
export type CompanyContactView = Omit<CompanyContact, "email"> & {
  email: import("@/models/contact-reveal").ProtectedEmail | null;
  /** The paper-plane should become a mailto: once the email is revealed. */
  mailtoMessaging?: boolean;
  /**
   * Opaque id for list memberships (lib/contact-lists/contact-key.ts); null
   * when the row has nothing to identify the person by.
   */
  listKey?: string | null;
};

type ContactFile = { domain: string; source: string; contacts: CompanyContact[] };

const CONTACT_FILES: Record<string, ContactFile> = {
  [acebott.domain]: acebott as ContactFile,
  [acer.domain]: acer as ContactFile,
  // Empty until a real Action Mats export arrives; the directory contact fills the table meanwhile.
  [actionMats.domain]: actionMats as ContactFile,
  [activeFloor.domain]: activeFloor as ContactFile,
  [agLockdown.domain]: agLockdown as ContactFile,
  // The BETT record has no website, so this is reached via NAME_FALLBACKS.
  [aiTutoring.domain]: aiTutoring as ContactFile,
  [abStudios.domain]: abStudios as ContactFile,
  // Keyed by the BETT record's website (4matrixcloud.com), not the CSV's 4matrix.com.
  [fourMatrix.domain]: fourMatrix as ContactFile,
  [airia.domain]: airia as ContactFile,
  [albion.domain]: albion as ContactFile,
  [anton.domain]: anton as ContactFile,
  [aqa.domain]: aqa as ContactFile,
  [aresline.domain]: aresline as ContactFile,
  [aspiraCloud.domain]: aspiraCloud as ContactFile,
  [audiebant.domain]: audiebant as ContactFile,
  [avocor.domain]: avocor as ContactFile,
  [benMaker.domain]: benMaker as ContactFile,
  [blocksi.domain]: blocksi as ContactFile,
  // Imported with --only-company: the sheet also lists three Blocksi Inc people.
  [briskTeaching.domain]: briskTeaching as ContactFile,
  [bromcom.domain]: bromcom as ContactFile,
  [cardExchange.domain]: cardExchange as ContactFile,
  [carolina.domain]: carolina as ContactFile,
  [clarion.domain]: clarion as ContactFile,
  [classDojo.domain]: classDojo as ContactFile,
  [classera.domain]: classera as ContactFile,
  [classLink.domain]: classLink as ContactFile,
  [classroomscreen.domain]: classroomscreen as ContactFile,
  [clever.domain]: clever as ContactFile,
  [cloudDesignBox.domain]: cloudDesignBox as ContactFile,
  [codeMonkey.domain]: codeMonkey as ContactFile,
  [communityPlaythings.domain]: communityPlaythings as ContactFile,
  [cosafe.domain]: cosafe as ContactFile,
  // Hand-corrected after import (see the file's "source" note): re-importing
  // would bring back Ravi Ranjan's shifted row.
  [compro.domain]: compro as ContactFile,
  [cpoms.domain]: cpoms as ContactFile,
  [crbCunninghams.domain]: crbCunninghams as ContactFile,
  [crickSoftware.domain]: crickSoftware as ContactFile,
  // Includes two doubtful rows kept on the owner's "delete nothing" rule:
  // a "Yes Yes Yes…" name and a Kenyan post-harvest manager.
  [dataHarvest.domain]: dataHarvest as ContactFile,
  [deesha.domain]: deesha as ContactFile,
  [dily.domain]: dily as ContactFile,
  [docex.domain]: docex as ContactFile,
  [edpuzzle.domain]: edpuzzle as ContactFile,
  [eduSofx.domain]: eduSofx as ContactFile,
  [eduflix.domain]: eduflix as ContactFile,
  // Hand-corrected after import: Nimat Asunogie's row was shifted.
  [eduTechGlobal.domain]: eduTechGlobal as ContactFile,
  [epson.domain]: epson as ContactFile,
  [eset.domain]: eset as ContactFile,
  [everybodyCounts.domain]: everybodyCounts as ContactFile,
  [fortinet.domain]: fortinet as ContactFile,
  [gecko.domain]: gecko as ContactFile,
  [globisens.domain]: globisens as ContactFile,
  [etapa.domain]: etapa as ContactFile,
  [hp.domain]: hp as ContactFile,
  [hyett.domain]: hyett as ContactFile,
  [iScreamMedia.domain]: iScreamMedia as ContactFile,
  [ictDirect.domain]: ictDirect as ContactFile,
  [indivitech.domain]: indivitech as ContactFile,
  [indota.domain]: indota as ContactFile,
  [infento.domain]: infento as ContactFile,
  [intel.domain]: intel as ContactFile,
  // Imported with --only-company: the sheet also lists an Intel employee.
  [interactive365.domain]: interactive365 as ContactFile,
  // 2026-11-23 batch. Imported with --only-company: netsupport/netsweeper/nutkase
  // (combined files). MPS: Tom Critchley's shifted row hand-realigned.
  [irisEducation.domain]: irisEducation as ContactFile,
  [ixl.domain]: ixl as ContactFile,
  [jamf.domain]: jamf as ContactFile,
  [jpik.domain]: jpik as ContactFile,
  [kahoot.domain]: kahoot as ContactFile,
  [kami.domain]: kami as ContactFile,
  [kidsCover.domain]: kidsCover as ContactFile,
  [lapSafe.domain]: lapSafe as ContactFile,
  [lightspeed.domain]: lightspeed as ContactFile,
  [littleGreenButton.domain]: littleGreenButton as ContactFile,
  [locker.domain]: locker as ContactFile,
  [locknCharge.domain]: locknCharge as ContactFile,
  [logiBrothers.domain]: logiBrothers as ContactFile,
  [loudwater.domain]: loudwater as ContactFile,
  [lynxNetworks.domain]: lynxNetworks as ContactFile,
  [lyreco.domain]: lyreco as ContactFile,
  [madlen.domain]: madlen as ContactFile,
  [markus.domain]: markus as ContactFile,
  [mooka.domain]: mooka as ContactFile,
  [mozaik.domain]: mozaik as ContactFile,
  [mps.domain]: mps as ContactFile,
  [mrsWordsmith.domain]: mrsWordsmith as ContactFile,
  [netCtrl.domain]: netCtrl as ContactFile,
  [netSupport.domain]: netSupport as ContactFile,
  [netsweeper.domain]: netsweeper as ContactFile,
  [nutKase.domain]: nutKase as ContactFile,
  [okulyo.domain]: okulyo as ContactFile,
  [omadaTpLink.domain]: omadaTpLink as ContactFile,
  [openLms.domain]: openLms as ContactFile,
  [padlet.domain]: padlet as ContactFile,
  [paperly.domain]: paperly as ContactFile,
  [parentPay.domain]: parentPay as ContactFile,
  [pearltrees.domain]: pearltrees as ContactFile,
  [phlowAcademy.domain]: phlowAcademy as ContactFile,
  [phoneLocker.domain]: phoneLocker as ContactFile,
  [redboxVr.domain]: redboxVr as ContactFile,
  [revoducate.domain]: revoducate as ContactFile,
  [pasco.domain]: pasco as ContactFile,
  [pwdSupplies.domain]: pwdSupplies as ContactFile,
  [robopack.domain]: robopack as ContactFile,
  [schoolAi.domain]: schoolAi as ContactFile,
  [schoolBusNet.domain]: schoolBusNet as ContactFile,
  [schoolsBroadband.domain]: schoolsBroadband as ContactFile,
  [screenBeam.domain]: screenBeam as ContactFile,
  [securly.domain]: securly as ContactFile,
  [seesaw.domain]: seesaw as ContactFile,
  [sendient.domain]: sendient as ContactFile,
  [signInApp.domain]: signInApp as ContactFile,
  [simplyhealth.domain]: simplyhealth as ContactFile,
  [skolaris.domain]: skolaris as ContactFile,
  [skolon.domain]: skolon as ContactFile,
  [surpass.domain]: surpass as ContactFile,
  [switch4Schools.domain]: switch4Schools as ContactFile,
  [switchshop.domain]: switchshop as ContactFile,
  [teachersTalkRadio.domain]: teachersTalkRadio as ContactFile,
  [tet.domain]: tet as ContactFile,
  [educationSpace.domain]: educationSpace as ContactFile,
  [toddle.domain]: toddle as ContactFile,
  [topiq.domain]: topiq as ContactFile,
  [trimble.domain]: trimble as ContactFile,
  [truScholar.domain]: truScholar as ContactFile,
  [tts.domain]: tts as ContactFile,
  [ubiquiti.domain]: ubiquiti as ContactFile,
  [vapeGuardian.domain]: vapeGuardian as ContactFile,
  [venturEd.domain]: venturEd as ContactFile,
  [verkada.domain]: verkada as ContactFile,
  [veryPc.domain]: veryPc as ContactFile,
  [wiris.domain]: wiris as ContactFile,
  [zagg.domain]: zagg as ContactFile,
  [zioxi.domain]: zioxi as ContactFile,
  [manMade1821.domain]: manMade1821 as ContactFile,
  [aestheticSystems.domain]: aestheticSystems as ContactFile,
  [biotecItalia.domain]: biotecItalia as ContactFile,
  [alfaMedicalAestetica.domain]: alfaMedicalAestetica as ContactFile,
  [almaAcademy.domain]: almaAcademy as ContactFile,
  [beautyServices.domain]: beautyServices as ContactFile,
  [dental3dStore.domain]: dental3dStore as ContactFile,
  [dental3dcelo.domain]: dental3dcelo as ContactFile,
  [dental3mcConcept.domain]: dental3mcConcept as ContactFile,
  [dental3shape.domain]: dental3shape as ContactFile,
  [dentalAdec.domain]: dentalAdec as ContactFile,
  [dentalActeon.domain]: dentalActeon as ContactFile,
  [aeb4cccc.domain]: aeb4cccc as ContactFile,
  [aeb7c7.domain]: aeb7c7 as ContactFile,
  [aebAlcom.domain]: aebAlcom as ContactFile,
  [aebBrabant.domain]: aebBrabant as ContactFile,
  [aebComdes.domain]: aebComdes as ContactFile,
  [aebDemcon.domain]: aebDemcon as ContactFile,
  [aebEbv.domain]: aebEbv as ContactFile,
  [aebEurocircuits.domain]: aebEurocircuits as ContactFile,
  [aebGroupSsl.domain]: aebGroupSsl as ContactFile,
  [aebInnomatix.domain]: aebInnomatix as ContactFile,
  [aebInvisto.domain]: aebInvisto as ContactFile,
  [aebIsatronick.domain]: aebIsatronick as ContactFile,
  [aebKuk.domain]: aebKuk as ContactFile,
  [aebNcab.domain]: aebNcab as ContactFile,
  [aebNinix.domain]: aebNinix as ContactFile,
  [aebPhoenix.domain]: aebPhoenix as ContactFile,
  [aebPilipili.domain]: aebPilipili as ContactFile,
  [aebRutronik.domain]: aebRutronik as ContactFile,
  [aebSmans.domain]: aebSmans as ContactFile,
  [aebVink.domain]: aebVink as ContactFile,
  [aebViro.domain]: aebViro as ContactFile,
  [adekaAbTokyo.domain]: adekaAbTokyo as ContactFile,
};

/**
 * Companies whose paper-plane button opens the app's existing email workflow
 * (a mailto: link, as the Email column and exhibitor contact card use) for
 * contacts that have a real email. Nothing is sent automatically; contacts
 * without an email keep the inert button.
 */
const PAPER_PLANE_MAILTO = new Set([
  "briskteaching.com",
  "iris.co.uk",
  // 2026-11-24 company_contacts.xlsx batch.
  "pasco.com",
  "pwdsupplies.co.uk",
  "robopack.com",
  "schoolai.com",
  "schoolbusnet.eu",
  "schoolsbroadband.co.uk",
  "screenbeam.com",
  // 2026-11-24 new_contacts_only.xlsx batch.
  "securly.com",
  "seesaw.com",
  "sendient.ai",
  "signinapp.com",
  "simplyhealth",
  "skolaris.net",
  "skolon.com",
  "surpass.com",
  "switch4schools.com.au",
  "switchshop.co.uk",
  // 2026-11-24 five-company workbook.
  "teacherstalkradio",
  "tet.co.uk",
  "theeducationspace.co.uk",
  "toddleapp.com",
  // 2026-11-25 Company_People_Contacts.xlsx.
  "topiq",
  "sketchup.trimble.com",
  "truscholar.io",
  "tts-group.co.uk",
  "ui.com",
  "vapeguardian.com",
  "venturedsolutions.com",
  "verkada.com",
  "very-pc.co.uk",
  "wiris.com",
  // 2026-11-25 ZAGG_Zioxi_Contacts.xlsx.
  "zagg.com",
  "zioxi.com",
  // 2026-12-03 Aestetica Napoli exhibitors.
  "1821manmade",
  "aestheticsystems",
  "biotecitalia",
  "alfamedical-aestetica",
  "almaacademy",
  "beautyservices",
  // 2026-12-03 ADF Congrès Paris dental exhibitors.
  "3ddentalstore.fr",
  "3dcelo.com",
  "3mc-concept.fr",
  "3shape.com",
  "a-dec.fr",
  "acteon-adf",
]);

/**
 * Company name shown on every contact row, replacing the sheet's value — used
 * when the owner asked for the exhibitor's full name ("Albion Computers Plc")
 * where the export wrote a shorter one ("Albion Computers").
 */
const COMPANY_NAME_OVERRIDES: Record<string, string> = {
  "albion.co.uk": "Albion Computers Plc",
  "aresline.com": "Aresline",
  "benmaker.com": "BenMaker Early Age Education Equipment Industry Trade and Services Inc",
  "blocksi.net": "Blocksi",
};

/**
 * Mobile number shown on every contact of a company, replacing whatever the
 * sheet or directory had. Set by the owner's explicit instruction, kept here
 * rather than in the JSON so re-importing the sheet cannot drop it.
 */
const MOBILE_OVERRIDES: Record<string, string> = {
  // Owner-supplied 2026-11-18, reformatted 2026-11-22. Note: the BETT directory lists "45 31 700 729".
  "activefloor.com": "45 30 70 07 29",
  // Owner-supplied 2026-11-18; matches the BETT directory's "86 13378429333".
  "acebott.com": "86 133 7842 9333",
  // Owner-supplied 2026-11-18; matches the BETT directory's "44 203 518 7212".
  "aglockdown.com": "44 203 518 7212",
  // Owner-supplied 2026-11-19; matches the BETT directory's "1 914 220 2699".
  "airia.com": "1 914 220 2699",
  // Owner-supplied 2026-11-19; matches the BETT directory's "44 333 006 6025".
  "albion.co.uk": "44 333 006 6025",
  // Owner-supplied 2026-11-19; matches the BETT directory's "44 161 696 5995".
  "aqa.org.uk": "44 161 696 5995",
  // Owner-supplied 2026-11-19; matches the BETT directory's "39 0445 314931".
  "aresline.com": "39 0445 314931",
  // Owner-supplied 2026-11-19 (also stored in the JSON via --mobile); matches
  // the BETT directory's "44 24 7697 0550".
  "aspiracloud.com": "44 24 7697 0550",
  // Owner-supplied 2026-11-19 (also stored in the JSON via --mobile); matches
  // the BETT directory's "44 3331 882 324".
  "audiebant.co.uk": "44 3331 882 324",
  // Owner-supplied 2026-11-19 (also stored in the JSON via --mobile); matches
  // the BETT directory's "44 333 300 3457".
  "avocor.com": "44 333 300 3457",
  // Owner-supplied 2026-11-19 (also stored in the JSON via --mobile); matches
  // the BETT directory's "90 224 504 15 97".
  "benmaker.com": "90 224 504 15 97",
  // Owner-supplied 2026-11-19 (also stored in the JSON via --mobile); matches
  // the BETT directory's "1 877 693 4822".
  "blocksi.net": "1 877 693 4822",
  // Owner-supplied 2026-11-19 (also stored in the JSON via --mobile); matches
  // the BETT directory's "44 20 8290 7100".
  "bromcom.com": "+44 20 8290 7100",
  // Owner-supplied 2026-11-19 (also stored in the JSON via --mobile); matches
  // the BETT directory's "1 925-529-4999".
  "cardexchangeid.com": "+1 925-529-4999",
  // Owner-supplied 2026-11-19, used exactly as given (also stored via --mobile).
  // Note: one digit short of the BETT directory's "1 800-334-5551".
  "carolina.com": "1 800-334-551",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 333 222 6633".
  "clarioncomms.com": "44 333 222 6633",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "1 414 687 - 5892".
  "classera.com": "1 414 687-5892",
  // Owner-supplied 2026-11-19, as written (also stored via --mobile); same
  // digits as the BETT directory's "1 888 963-7550".
  "classlink.com": "1 888963-7550",
  // Owner-supplied 2026-11-19, used exactly as given (also stored via --mobile).
  // Note: the BETT directory has "1 877 578 5572" (…55… vs …56…).
  "clever.com": "1 877 578 5672",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 1482 688890".
  "clouddesignbox.co.uk": "44 1482 688890",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "1 888 299 3294".
  "codemonkey.com": "1 888 299 3294",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 1580 883310".
  "communityplaythings.co.uk": "44 1580 883310",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "46 840 940 020".
  "cosafe.com": "46 840 940 020",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "91 11 42011900".
  "comprotechnologies.com": "91 11 42011900",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 1756 79 7766".
  "cpoms.co.uk": "44 1756 79 7766",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 333 014 3065".
  "crbcunninghams.co.uk": "44 333 014 3065",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 1604 671691".
  "cricksoft.com": "44 1604 671691",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 1525 373666".
  "data-harvest.co.uk": "44 1525 373666",
  // Owner-supplied 2026-11-19 (also stored via --mobile); matches the BETT
  // directory's "44 1403 338608".
  "docex360.co.uk": "44 1403 338608",
  // 2026-11-22 batch — owner-supplied, each matches that company's BETT
  // directory phone; also stored in the JSON via --mobile.
  "eset.com": "44 1202 405 405",
  "fortinet.com": "+1-866-868-3678",
  "geckoengage.com": "44 131 541 2296",
  "hp.com": "1 650 857 1501",
  "hyetteducation.com": "44 7715579033",
  "i-screammedia.com": "+82-2-3440-2300",
  "ict-direct.co.uk": "44 1254 820 980",
  "indivi.tech": "90 539 843 77 54",
  "indota.com": "31 592 201 351",
  "infento.com": "31 20 261 64 50",
  "interactive365.co.uk": "44 20 3621 4714",
  // 2026-11-22 master list: first shared number for these two (also stored in the JSON).
  "4matrixcloud.com": "44 203 475 4463",
  "edpuzzle.com": "1 650 336 4934",
  // 2026-11-23 batch — owner-supplied (also stored via --mobile). Jamf, LapSafe and
  // MPS differ by a digit from their BETT directory phones (flagged to the owner).
  "iris.co.uk": "44 344 815 5555",
  "ixl.com": "1 855 255-8800",
  "jamf.com": "44 20 4572 655",
  "jpik.com": "351 229 993 900",
  "kidscover.eu": "31 70 820 1040",
  "lapsafe.com": "44 1787 226 16",
  "lightspeedsystems.com": "44 20 4534 5200",
  "littlegreenbutton.com": "44 1263 888365",
  "locker.co.uk": "44 844 549 9500",
  "lockncharge.com": "44 208 441 4107",
  "lynxnetworks.co.uk": "44 1908 633833",
  "why.lyreco.com": "44 8000 85 85 85",
  "madlen.io": "90 545 542 0511",
  "mooka.ie": "353 74 970 6715",
  "mpsuk.net": "44 800 999 6066",
  "mrswordsmith.com": "44 303 123 1113",
  "net-ctrl.co.uk": "44 1473 281 211",
  "netsupportsoftware.com": "44 1778 382270",
  "netsweeper.com": "1 519-772-0889",
  // 2026-11-23 six-company CSV — owner-supplied, match the BETT directory phones.
  "okulyo.com": "+90 850 307 7242",
  "tp-link.com": "+44 345 147 0017",
  "paperly.education": "+61 1300 472 737",
  // 2026-11-23 all8companies.csv — owner-supplied, match the BETT directory phones.
  "pearltrees.com": "+33 143 489 462",
  "phonelocker.com": "+44 203 161 8121",
  "redboxvr.com": "+44 1253 804802",
  // 2026-11-24 company_contacts.xlsx — owner-supplied, match the BETT directory phones.
  "pasco.com": "1 800-772-8700",
  "pwdsupplies.co.uk": "44 800 999 5683",
  "robopack.com": "45 70 22 11 55",
  "schoolai.com": "1 801-396-0051",
  "schoolbusnet.eu": "30 2109622633",
  "schoolsbroadband.co.uk": "44 1133 222 333",
  "screenbeam.com": "1 800 752 7820",
  // 2026-11-24 new_contacts_only.xlsx — owner-supplied, match the BETT directory phones.
  "securly.com": "44 808 164 9773",
  "seesaw.com": "1 855 673 3729",
  "sendient.ai": "44 1926 811777",
  "signinapp.com": "44 333 016 3551",
  "skolaris.net": "420 777 267 735",
  "surpass.com": "44 1274 203 250",
  "switch4schools.com.au": "61 7 3186 9417",
  "switchshop.co.uk": "44 1438 831870",
  // 2026-11-24 five-company workbook — owner-supplied, match the BETT directory phones.
  "tet.co.uk": "44 20 7553 9950",
  "theeducationspace.co.uk": "44 20 8249 6900",
  // 2026-11-25 Company_People_Contacts.xlsx — owner-supplied, match the BETT directory phones.
  "truscholar.io": "91 84848 13210",
  "tts-group.co.uk": "44 800 138 1370",
  "vapeguardian.com": "44 330 133 0758",
  "venturedsolutions.com": "44 20 7237 8456",
  "verkada.com": "1 650 514-2500",
  "very-pc.co.uk": "44 114 321 8609",
  "wiris.com": "34 932 804 805",
  // 2026-11-25 ZAGG_Zioxi_Contacts.xlsx — owner-supplied, match the BETT directory phones.
  "zagg.com": "+1-800-700-9244",
  "zioxi.com": "44 1844 280123",
  // 2026-12-03 ADF Congrès Paris — owner-supplied, each for its own company only.
  // 3Dcelo: owner-corrected 2026-12-03 to the ADF directory phone (never the earlier 8884567890).
  "3dcelo.com": "+33188468250",
  // A-dec (ADF exhibitor a-dec.fr only — not A-dec Dental UK); matches the ADF directory phone.
  "a-dec.fr": "0148133738",
};

/** The show directory's own named contact, as stored on EventExhibitor. */
export type DirectoryContact = {
  firstName: string | null;
  lastName: string | null;
  designation: string | null;
  email: string | null;
  phone: string | null;
  country: string | null;
  personLinkedInUrl: string | null;
  companyLinkedInUrl: string | null;
  companyName: string;
  /** EventExhibitor.id — lets EXHIBITOR_ID_FALLBACKS pick one show's record when several share a name. */
  id?: string;
  /** EventExhibitor.eventSlug — lets event-level rules (PAPER_PLANE_MAILTO_EVENTS) apply. */
  eventSlug?: string | null;
};

/** Case- and punctuation-insensitive; keeps non-Latin letters (no `u` flag — tsconfig has no target). */
const nameKey = (name: string) =>
  name.toLowerCase().replace(/[\s.,'’\-_()/\\]+/g, "");

/**
 * Exhibitor name → contact-file domain, for exhibitor records that have no
 * website (so no domain to key on). Exact normalised name only.
 */
const NAME_FALLBACKS: Record<string, string> = {
  [nameKey("AITutoring.me")]: "aitutoring.me",
  // BETT lists NutKase with no website.
  [nameKey("NutKase")]: "nutkase",
  // BETT lists Simplyhealth with no website (only exhibitor of that exact name).
  [nameKey("Simplyhealth")]: "simplyhealth",
  // BETT lists Teachers Talk Radio with no website (only exhibitor of that exact name).
  [nameKey("Teachers Talk Radio")]: "teacherstalkradio",
  // BETT lists TopIQ with no website (only exhibitor of that exact name).
  [nameKey("TopIQ")]: "topiq",
  // Aestetica Napoli 2026 exhibitors, listed with no website (each the only exhibitor of that name).
  [nameKey("18.21 MAN MADE")]: "1821manmade",
  [nameKey("Aesthetic Systems")]: "aestheticsystems",
  [nameKey("BIOTEC ITALIA")]: "biotecitalia",
  [nameKey("Alma Academy")]: "almaacademy",
};

const blank = (value: string | null | undefined) => !value || !value.trim();

/**
 * A LinkedIn profile URL reduced to its /in/<slug>, so the same profile matches
 * across country subdomains, percent-encoding and trailing slashes.
 */
function linkedInKey(url: string | null | undefined): string | null {
  if (blank(url)) return null;
  let decoded = url!.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep the raw URL if it is not valid percent-encoding
  }
  const slug = decoded.toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/)?.[1];
  return slug ?? null;
}

/** Lower-case ASCII letters/digits only, accents folded ("Würtz" → "wurtz"). */
const asciiKey = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

/**
 * Whether a LinkedIn /in/ URL plausibly belongs to the named person: its slug
 * contains their first or last name (or a 3+ letter part of either). Real
 * slugs vary ("cjsmith87", "schory", "robatkins1982") but always carry one.
 */
function linkedInBelongsTo(
  url: string | null | undefined,
  firstName: string | null | undefined,
  lastName: string | null | undefined
): boolean {
  const slug = linkedInKey(url);
  if (!slug) return false;
  const slugKey = asciiKey(slug);
  const parts = [firstName, lastName]
    .flatMap((name) => (name ?? "").split(/[\s-]+/))
    .map(asciiKey)
    .filter((part) => part.length >= 3);
  return parts.some((part) => slugKey.includes(part));
}

/**
 * The contact-file key for an exhibitor: an explicit per-exhibitor id mapping
 * first (for records whose website is shared or not their own, e.g. ACTEON
 * GROUP lists linktr.ee), then its domain, then — for exhibitors the directory
 * published without a website — an exact (normalised) company-name match.
 * The name fallback is never used when a domain exists.
 */
function resolveContactKey(
  domain: string | null,
  companyName?: string | null,
  exhibitorId?: string | null
): string | null {
  return (
    (exhibitorId ? EXHIBITOR_ID_FALLBACKS[exhibitorId] : undefined) ||
    domain?.toLowerCase() ||
    // Object.hasOwn: a company called "Constructor" must not match Object.prototype.
    (companyName && Object.hasOwn(NAME_FALLBACKS, nameKey(companyName)) ? NAME_FALLBACKS[nameKey(companyName)] : undefined) ||
    null
  );
}

/**
 * Whether the exhibitor already has an imported contact list with people in it
 * (data/company-contacts). Used by the Prospeo batch to leave manually
 * imported companies alone; an empty placeholder file does not count.
 */
export function hasImportedContactList(domain: string | null, companyName?: string | null): boolean {
  const key = resolveContactKey(domain, companyName);
  return !!key && (CONTACT_FILES[key]?.contacts.length ?? 0) > 0;
}

/**
 * Exhibitor id → contact-file key, for a website-less exhibitor whose name is
 * shared by other shows' exhibitors (a name fallback would attach the list to
 * all of them), or whose website is not its own domain. Checked before the
 * domain and NAME_FALLBACKS; only these exact records match.
 */
const EXHIBITOR_ID_FALLBACKS: Record<string, string> = {
  // Aestetica Napoli 2026 "ALFA MEDICAL" — not the Alfa Medical at CCR London or Salon Look Madrid.
  "c5a11e5e-3668-4d6f-8f15-9a495d0de6da": "alfamedical-aestetica",
  // Aestetica Napoli 2026 "Beauty Service" (stand 336) — the workbook writes it "Beauty Services".
  // Linked by id, so "Lalique Beauty Services" (Paris Packaging Week) can never match.
  "75521e35-eff4-4149-a903-a0a33423d972": "beautyservices",
  // ADF Congrès Paris 2026 "ACTEON GROUP" — its website is linktr.ee/acteon.group, so the
  // domain key would be "linktr.ee". Not Acteon (ADIPEC, acteon.com) or Acteon UK.
  "5d2adfa9-2302-4455-add5-922871b7ec73": "acteon-adf",
  // Advanced Engineering Belgium, Ghent 2027 — only these records (see the imports above).
  "21bdd992-17ab-4911-a88d-ee8bac2c9d7d": "4cccc-aeb",
  "c85fac38-625b-4852-a88b-e10ce2757168": "7c7engineering-aeb",
  "4b481138-444e-4f9e-b02e-b0acd18353ae": "alcom-electronics-aeb",
  "df8ba235-b917-4736-92e2-39b9e7b0d960": "brabant-engineering-aeb",
  "6fd142f0-146d-46cb-952c-cd3d58be1755": "comdes-aeb",
  "28b4bb13-d036-464e-b5ca-7286b7bebc91": "demcon-aeb",
  "512a6ab8-5dce-41d5-82b7-4d19b8673640": "ebv-elektronik-aeb",
  "9b72b593-7749-4f30-9f1d-6ee5da4344d1": "eurocircuits-aeb",
  "8762c071-6d7d-4125-ac47-23ff20934119": "group-ssl-europe-aeb",
  "496150c4-fd97-4144-9583-6524d92d0836": "innomatix-aeb",
  "228137bd-9372-49c4-bf99-123dcd6fd338": "invisto-aeb",
  "a8ca2bc4-3975-400a-8dfb-32b758974329": "isatronick-aeb",
  // KUK_NCAB_Contacts.xlsx batch (same show).
  "dfbef6cf-b5ac-43a5-97ab-edd59f4f9319": "kuk-coils-aeb",
  "db8aa465-5121-4397-87f3-2218534115e4": "ncab-benelux-aeb",
  "05f9a164-d733-4a3e-b6e6-debcbc5934b4": "ninix-aeb",
  "5d158edf-4450-4f36-a4b0-d604f8274ff9": "phoenix-contact-aeb",
  "57c2539e-509a-4f60-b7c1-1dfdb31540f1": "pilipili-aeb",
  "51a2199d-8cec-4a21-9af3-c159706c219c": "rutronik-aeb",
  "99b56d7f-0617-4152-b3f4-afb0c6b0d286": "smans-aeb",
  "da4c6cc0-9210-4a42-8df4-b7a00f6ef10a": "vink-aeb",
  "30f90ee2-8b30-4185-9912-637a6c3f0006": "viro-aeb",
  // Adhesion & Bonding Expo Tokyo 2026 "ADEKA CORPORATION" (no website).
  "96ff7466-75ee-4d19-b9b7-803f1985c45c": "adeka-abtokyo",
};

/**
 * Companies whose People table shows the LinkedIn + paper-plane pair on every
 * row, inert where the contact has no LinkedIn URL. Everyone else shows "-"
 * for a missing contact LinkedIn (the owner's instruction for Acer et al.).
 */
const ALWAYS_SHOW_CONTACT_ICONS = new Set([
  "acebott.com",
  "abstudios.com",
  "4matrixcloud.com",
  "airia.com",
  "aitutoring.me",
  "albion.co.uk",
  "anton.app",
  "aqa.org.uk",
  "aresline.com",
  "aspiracloud.com",
  "audiebant.co.uk",
  "avocor.com",
  "benmaker.com",
  "blocksi.net",
  "briskteaching.com",
  "bromcom.com",
  "cardexchangeid.com",
  "carolina.com",
  "clarioncomms.com",
  "classdojo.com",
  "classera.com",
  "classlink.com",
  "classroomscreen.com",
  "clever.com",
  "clouddesignbox.co.uk",
  "codemonkey.com",
  "communityplaythings.co.uk",
  "cosafe.com",
  "comprotechnologies.com",
  "cpoms.co.uk",
  "crbcunninghams.co.uk",
  "cricksoft.com",
  "data-harvest.co.uk",
  "deesha.ai",
  "dilyclass.com",
  "docex360.co.uk",
  "edpuzzle.com",
  "edusofx.com",
  "eduflix.com",
  "edutech.global",
  "epson.co.uk",
  "eset.com",
  "everybodycounts.org.uk",
  "fortinet.com",
  "geckoengage.com",
  "globisens.net",
  "etapa.com.br",
  "hp.com",
  "hyetteducation.com",
  "i-screammedia.com",
  "ict-direct.co.uk",
  "indivi.tech",
  "indota.com",
  "infento.com",
  "intel.com",
  "interactive365.co.uk",
  // Prospeo pilot (contacts come from the ExhibitorContact table, not a file).
  "iris.co.uk",
  "ixl.com",
  "jamf.com",
  "jpik.com",
  "kahoot.com",
  "kamiapp.com",
  "kidscover.eu",
  "lapsafe.com",
  "lightspeedsystems.com",
  "littlegreenbutton.com",
  "locker.co.uk",
  "lockncharge.com",
  "logibros.com",
  "loudwater.io",
  "lynxnetworks.co.uk",
  "why.lyreco.com",
  "madlen.io",
  "markus.tech",
  "mooka.ie",
  "mozaweb.com",
  "mpsuk.net",
  "mrswordsmith.com",
  "net-ctrl.co.uk",
  "netsupportsoftware.com",
  "netsweeper.com",
  "nutkase",
  "okulyo.com",
  "tp-link.com",
  "openlms.net",
  "padlet.com",
  "paperly.education",
  "parentpay.com",
  "pearltrees.com",
  "phlow.academy",
  "phonelocker.com",
  "redboxvr.com",
  "revoducate.matrixlms.com",
  "pasco.com",
  "pwdsupplies.co.uk",
  "robopack.com",
  "schoolai.com",
  "schoolbusnet.eu",
  "schoolsbroadband.co.uk",
  "screenbeam.com",
  "securly.com",
  "seesaw.com",
  "sendient.ai",
  "signinapp.com",
  "simplyhealth",
  "skolaris.net",
  "skolon.com",
  "surpass.com",
  "switch4schools.com.au",
  "switchshop.co.uk",
  "teacherstalkradio",
  "tet.co.uk",
  "theeducationspace.co.uk",
  "toddleapp.com",
  "topiq",
  "sketchup.trimble.com",
  "truscholar.io",
  "tts-group.co.uk",
  "ui.com",
  "vapeguardian.com",
  "venturedsolutions.com",
  "verkada.com",
  "very-pc.co.uk",
  "wiris.com",
  "zagg.com",
  "zioxi.com",
  "1821manmade",
  "aestheticsystems",
  "biotecitalia",
  "alfamedical-aestetica",
  "almaacademy",
  "beautyservices",
  // 2026-12-03 ADF Congrès Paris dental exhibitors.
  "3ddentalstore.fr",
  "3dcelo.com",
  "3mc-concept.fr",
  "3shape.com",
  "a-dec.fr",
  "acteon-adf",
  // 2026-12-05 Advanced Engineering Belgium (Ghent 2027) exhibitors.
  "4cccc-aeb",
  "7c7engineering-aeb",
  "alcom-electronics-aeb",
  "brabant-engineering-aeb",
  "comdes-aeb",
  "demcon-aeb",
  "ebv-elektronik-aeb",
  "eurocircuits-aeb",
  "group-ssl-europe-aeb",
  "innomatix-aeb",
  "invisto-aeb",
  "isatronick-aeb",
  "kuk-coils-aeb",
  "ncab-benelux-aeb",
  "ninix-aeb",
  "phoenix-contact-aeb",
  "pilipili-aeb",
  "rutronik-aeb",
  "smans-aeb",
  "vink-aeb",
  "viro-aeb",
  "adeka-abtokyo",
]);

/**
 * Events whose every exhibitor People tab uses the 4Matrix contact-icon rule:
 * the LinkedIn + paper-plane pair on every row, inert where the contact has no
 * verified LinkedIn URL (owner's 2026-12-14 instruction). Matched by event slug
 * so the rule never leaks to the same company exhibiting at another show.
 */
/**
 * Events #91–#150 contact discovery (2026-12-14): every People tab on these
 * shows the LinkedIn + paper-plane pair, and the paper-plane takes the
 * existing mailto: action wherever the contact has an email (inert otherwise).
 * Shared exhibitor lists appear once: futurecom carries #91, tech-show-paris
 * carries #104/#106/#128, de-groene-sector #129/#130, cpm-collection #122/#142.
 */
const BATCH_60_EVENTS = [
  "futurecom-sao-paulo-2026-10-06",
  "care-show-birmingham-birmingham-2026-10-07",
  "care-show-london-london-2027-04-14",
  "carrefour-europeen-du-patchwork-sainte-marie-aux-mines-2026-09-17",
  "ccr-london-2026-10-01",
  "central-kentucky-home-and-garden-show-lexington-ky-2027-04-09",
  "centrestage-hong-kong-2026-09-02",
  "chemuk-expo-birmingham-2027-05-19",
  "chillventa-nuremberg-2026-10-13",
  "circular-tech-expo-farnborough-2026-10-13",
  "classic-expo-salzburg-salzburg-2026-10-16",
  "climate-world-moscow-moscow-2026-11-10",
  "tech-show-paris-paris-2026-11-18",
  "tech-week-singapore-singapore-2026-09-29",
  "coffee-fest-chicago-chicago-il-2027-06-11",
  "coffee-fest-dallas-fort-worth-fort-worth-tx-2026-10-17",
  "coffee-fest-new-york-new-york-ny-2027-03-07",
  "commercial-vehicle-show-birmingham-2027-04-20",
  "compamed-dusseldorf-2026-11-16",
  "concrete-expo-birmingham-2027-03-23",
  "concrete-show-south-america-sao-paulo-2026-08-25",
  "congres-atec-its-france-les-rencontres-de-la-mobilite-intelligente-montrouge-2027-01-19",
  "cosme-tech-osaka-osaka-2026-09-30",
  "cosme-week-osaka-osaka-2026-09-30",
  "cosmetic-360-paris-2026-10-14",
  "cphi-americas-miami-fl-2027-05-25",
  "cphi-europe-milan-2026-10-06",
  "cphi-india-new-delhi-2026-11-23",
  "cphi-middle-east-riyadh-2026-12-14",
  "cpm-collection-premiere-moscow-moscow-2026-09-01",
  "creativa-barcelona-barcelona-2026-11-05",
  "curve-montreal-montreal-qc-2027-07-01",
  "cwieme-berlin-berlin-2027-05-11",
  "cyber-security-world-asia-singapore-2026-09-29",
  "data-centre-world-asia-singapore-2026-09-29",
  "de-groene-sector-vakbeurs-hardenberg-2027-01-19",
  "decorex-international-london-2026-10-11",
  "deepwater-operations-galveston-tx-2026-11-03",
  "dentex-brussels-2026-10-01",
  "dentistry-show-london-london-2026-10-09",
  "designcon-santa-clara-ca-2027-02-02",
  "devlearn-las-vegas-nv-2026-11-04",
  "digital-dealer-conference-expo-las-vegas-nv-2026-09-22",
  "display-week-sid-2027-05-01",
  "dkm-konzepte-and-losungen-dortmund-2026-10-27",
  "downtown-raleigh-home-show-raleigh-nc-2027-01-22",
  "drema-poznan-2026-09-08",
  "drone-expo-london-2026-09-29",
  "dts-dental-technology-showcase-birmingham-2027-05-14",
  "dutch-pork-and-poultry-expo-hardenberg-2026-10-14",
  "e-tech-expo-tashkent-2026-11-10",
  "eastern-canadian-fisheries-expo-yarmouth-ns-2027-01-22",
  "ecommerce-expo-asia-singapore-2027-04-07",
  "edmonton-boat-and-sportsmen-s-show-edmonton-ab-2027-03-11",
];

/**
 * Events #151–#227 contact discovery (2026-12-14): the 36 events whose People
 * tabs received contacts. Same rule as BATCH_60_EVENTS (both icons on every
 * row; paper-plane = mailto: where the contact has an email). BETT is not here.
 */
const BATCH_77_EVENTS = [
  "edmonton-fall-home-show-edmonton-ab-2026-10-16",
  "electronica-munich-2026-11-10",
  "elektronikmassan-stockholm-2027-04-14",
  "empack-and-logistics-and-automation-porto-porto-2027-04-28",
  "empack-ghent-ghent-2026-09-22",
  "empack-madrid-madrid-2026-11-11",
  "empack-stockholm-stockholm-2026-09-30",
  "empack-zurich-zurich-2027-01-27",
  "environments-for-aging-conference-expo-charlotte-nc-2027-04-12",
  "estetika-brussels-2026-10-10",
  "eurasia-door-fair-istanbul-2026-11-21",
  "eurasia-glass-fair-istanbul-2026-11-21",
  "eurasia-packaging-istanbul-istanbul-2026-10-13",
  "eurasia-window-fair-istanbul-2026-11-21",
  "euro-defence-expo-essen-2026-09-22",
  "eurocis-dusseldorf-2027-02-16",
  "expocasa-torino-torino-2026-10-01",
  "expovet-lebbeke-2026-10-24",
  "fakuma-friedrichshafen-2026-10-12",
  "fastener-fair-eurasia-istanbul-2026-09-17",
  "fastfood-and-cafe-and-restaurant-expo-goteborg-gothenburg-2026-09-16",
  "fastfood-and-cafe-and-restaurant-expo-helsinki-helsinki-2027-01-13",
  "fi-europe-food-ingredients-europe-frankfurt-2026-11-17",
  "fi-india-food-ingredients-india-mumbai-2026-08-26",
  "fi-south-america-sao-paulo-2026-08-04",
  "fire-show-sao-paulo-2026-10-06",
  "fisp-sao-paulo-2026-10-06",
  "florian-dresden-2026-10-08",
  "flowers-expo-moscow-2026-09-07",
  "flowers-expo-russia-moscow-2026-09-07",
  "flowersexpo-moscow-2026-09-07",
  "fmb-messe-bad-salzuflen-2026-11-03",
  "foire-internationale-de-saint-etienne-saint-etienne-2026-09-18",
  "forum-franchise-cote-d-azur-mandelieu-la-napoule-2026-11-17",
  "forum-franchise-grand-ouest-nantes-2026-09-17",
  "forum-franchise-lyon-lyon-2026-10-08",
];

/**
 * Events #151–#250 contact discovery (2026-12-17): the whole authorised scope, so
 * every People tab on these shows follows one rule: both contact icons and the
 * company LinkedIn logo on every row, inert where no verified URL exists.
 * #153, #154 and #191 have no CRM exhibitor list, so no slug. BETT is not here.
 */
const BATCH_100_EVENTS = [
  ...BATCH_77_EVENTS,
  "edmonton-renovation-show-edmonton-ab-2027-01-29",
  "ekonomi-and-foretag-stockholm-2026-09-23",
  "electricity-transformation-canada-toronto-on-2026-10-19",
  "electronic-asia-hong-kong-2026-10-13",
  "elektronikmassan-stockholm-stockholm-2027-04-14",
  "elmassan-stockholm-stockholm-2026-10-14",
  "embedded-world-north-america-anaheim-ca-2026-09-22",
  "enviropro-strasbourg-strasbourg-2026-10-07",
  "equip-expo-louisville-ky-2026-10-21",
  "equiphotel-paris-paris-2026-11-02",
  "euro-blech-hannover-2026-10-20",
  "exhibitor-live-denver-co-2027-02-14",
  "expolux-sao-paulo-2026-09-15",
  "expoprotection-paris-2026-11-03",
  "facts-comic-con-ghent-2026-10-31",
  "farm-business-innovation-birmingham-2026-11-04",
  "farm-progress-show-boone-ia-2026-09-01",
  "farmaforum-madrid-2026-09-22",
  "fashion-sourcing-tokyo-tokyo-2026-10-07",
  "fashionex-carpi-2026-11-01",
  "fastener-fair-stuttgart-stuttgart-2027-04-06",
  "fastighetsmassan-stockholm-stockholm-2027-03-10",
  "fdic-fire-departments-instructors-conference-indianapolis-in-2027-04-12",
  "feriarte-madrid-2026-11-21",
  "fiaa-madrid-2026-09-22",
  "fibo-cologne-2027-04-08",
  "adhesion-and-bonding-expo-tokyo-chiba-2026-09-30",
  "fitur-madrid-2027-01-20",
  "foire-bernoise-du-vin-bern-2026-10-09",
  "foire-de-montlucon-montlucon-2026-10-03",
  "foire-du-livre-de-bruxelles-brussels-2027-03-18",
  "foire-internationale-de-chatou-chatou-2026-09-25",
  "foire-internationale-de-grenoble-grenoble-2026-10-30",
  "food-hotel-tech-paris-paris-2027-03-31",
  "forum-piscine-bologna-2027-02-10",
  "fredericton-home-show-fredericton-nb-2027-04-09",
  "fruit-attraction-sao-paulo-sao-paulo-2027-04-06",
  "wmf-china-international-furniture-machinery-and-woodworking-machinery-fair-shanghai-shanghai-2026-09-05",
  "future-lighting-gorinchem-2026-11-18",
  "futurebuild-belgium-brussels-2027-01-27",
  "futurecom-sao-paulo-2026-10-06",
  "futurmoda-alicante-2026-10-14",
  "g2e-global-gaming-expo-las-vegas-nv-2026-09-28",
  "gardex-chiba-2026-10-07",
  "gaudeamus-bratislava-bratislava-2026-10-06",
  "gaudeamus-brno-brno-2026-10-20",
  "gaudeamus-kosice-kosice-2026-09-22",
  "gaudeamus-nitra-nitra-2026-11-03",
  "general-practice-conference-and-exhibition-brisbane-brisbane-2026-09-12",
  "gitex-global-dubai-2026-12-07",
  "glasstec-dusseldorf-2026-10-20",
  "global-produce-and-floral-show-orlando-fl-2026-10-15",
  "going-global-live-london-london-2026-11-11",
  "grand-pavois-de-la-rochelle-la-rochelle-2026-09-22",
  "grand-strand-gift-and-resort-merchandise-show-myrtle-beach-sc-2026-12-07",
  "grassimesse-leipzig-2026-10-23",
  "great-american-outdoor-show-harrisburg-pa-2027-02-06",
  "greater-charlotte-home-landscape-show-concord-nc-2027-01-22",
  "green-factory-expo-japan-nagoya-nagoya-2026-11-25",
  "green-ghent-ghent-2026-09-27",
  "greenbuild-expo-new-york-ny-2026-10-20",
];

/**
 * Events #251–#309 contact discovery (2026-12-22): same rule as BATCH_100_EVENTS.
 * #265 is the same show as #264; #295 and #296 (IGES) have no CRM exhibitor list.
 */
const BATCH_309_EVENTS = [
  "cphi-europe-milan-2026-10-06",
  "growtech-middle-east-dubai-2026-09-08",
  "gulfood-manufacturing-dubai-2026-11-03",
  "halifax-fall-home-show-halifax-ns-2026-10-02",
  "halloween-and-party-expo-new-orleans-la-2027-01-11",
  "hampton-court-palace-festive-fayre-molesey-2026-12-04",
  "hardware-pioneers-max-london-2027-06-09",
  "harrogate-homebuilding-and-renovating-show-harrogate-2026-10-30",
  "harrogate-international-nursery-fair-harrogate-2026-10-18",
  "hausbau-energie-bern-2026-11-05",
  "hausbau-energie-messe-bern-2026-11-05",
  "hcd-healthcare-design-expo-and-conference-new-orleans-la-2026-10-17",
  "hd-expo-conference-las-vegas-nv-2027-05-04",
  "heroes-comic-con-brussels-2026-10-17",
  "heroes-dutch-comic-con-utrecht-2026-11-21",
  "heroes-made-in-asia-utrecht-2027-03-20",
  "hia-home-ideas-show-melbourne-melbourne-2027-04-01",
  "highways-uk-birmingham-2026-10-14",
  "himss-global-health-conference-and-exhibition-chicago-il-2027-04-05",
  "hix-hotel-interiors-experience-london-2026-11-25",
  "hol-expo-kielce-2026-10-14",
  "hong-kong-international-wine-and-spirits-fair-hong-kong-2026-11-05",
  "hong-kong-watch-and-clock-hong-kong-2026-09-01",
  "horeca-expo-ghent-ghent-2026-11-15",
  "horeca-vakbeurs-hardenberg-2027-02-01",
  "horecava-amsterdam-2027-01-11",
  "horticontact-gorinchem-2027-02-10",
  "hostech-by-tusid-istanbul-2026-11-10",
  "hr-technologies-france-paris-2027-01-20",
  "husker-harvest-days-grand-island-ne-2026-09-15",
  "hydrogen-technology-expo-europe-hamburg-2026-10-20",
  "iaapa-attractions-expo-orlando-fl-2026-11-16",
  "iaapa-expo-asia-2027-06-01",
  "iaapa-expo-europe-london-2026-09-21",
  "ibte-international-baby-products-and-toys-expo-indonesia-jakarta-2026-08-19",
  "icast-orlando-fl-2027-07-13",
  "ice-europe-munich-2027-03-09",
  "ideal-home-show-london-2027-04-02",
  "ideal-home-show-canada-halifax-ns-2027-04-02",
  "ideo-bain-paris-2026-09-28",
  "ifat-brasil-sao-paulo-2027-06-23",
  "ifco-istanbul-fashion-connection-istanbul-2026-08-19",
  "iftm-top-resa-paris-2026-09-15",
  "ijk-international-jewellery-kobe-kobe-2027-05-20",
  "ijs-istanbul-jewelry-show-istanbul-2026-09-30",
  "ijt-autumn-international-jewellery-autumn-yokohama-2026-10-28",
  "ijt-kobe-international-jewellery-kobe-kobe-2027-05-20",
  "iltm-asia-pacific-singapore-2027-06-28",
  "imarc-international-mining-and-resources-conference-sydney-2026-10-27",
  "in-cosmetics-asia-bangkok-2026-11-03",
  "in-cosmetics-global-barcelona-2027-04-06",
  "in-cosmetics-korea-incheon-2027-06-22",
  "incoda-gorinchem-2026-09-21",
  "incoda-interieur-collectie-dagen-gorinchem-2026-09-21",
  "indian-gaming-trade-show-and-convention-las-vegas-nv-2027-04-19",
  "indiana-flower-patio-show-indianapolis-in-2027-03-13",
];

/** Events #310–#401 (contact discovery of 2026-12-22): same People-tab icon behaviour as BETT SHOW. */
const BATCH_401_EVENTS = [
  "industrie-and-maintenance-namur-2026-11-24",
  "ineltec-zurich-2026-09-09",
  "infocomm-china-beijing-2027-04-14",
  "infocomm-india-mumbai-2026-09-16",
  "cphi-americas-miami-fl-2027-05-25",
  "infosecurity-europe-london-2027-06-08",
  "infra-relatiedagen-hardenberg-hardenberg-2027-02-16",
  "inside-self-storage-world-expo-iss-expo-las-vegas-nv-2027-03-30",
  "installer-show-uk-birmingham-2027-06-22",
  "interclima-elec-paris-2026-09-28",
  "intermach-brasil-joinville-sc-2027-07-13",
  "intermob-istanbul-2026-09-17",
  "intermodal-europe-rotterdam-2026-11-10",
  "taiwan-smart-agriweek-taipei-2026-09-08",
  "international-ces-las-vegas-nv-2027-01-06",
  "international-powder-and-bulk-solids-rosemont-il-2027-04-27",
  "international-restaurant-and-foodservice-show-of-new-york-new-york-ny-2027-03-07",
  "international-smart-building-technologies-electric-lighting-and-electronics-exhibition-istanbul-2026-09-30",
  "international-workboat-show-new-orleans-la-2026-12-02",
  "interphex-new-york-ny-2027-04-13",
  "interplast-joinville-sc-2026-08-25",
  "intertraffic-americas-mexico-city-2027-06-08",
  "intrafood-kortrijk-2026-09-30",
  "fashion-sourcing-tokyo-tokyo-2026-10-07",
  "ipc-apex-expo-anaheim-ca-2027-04-03",
  "ise-integrated-systems-europe-barcelona-2027-02-02",
  "ism-cologne-2027-01-31",
  "iss-world-expo-las-vegas-nv-2027-03-30",
  "issa-cleaning-and-hygiene-expo-melbourne-2026-10-08",
  "issa-show-north-america-las-vegas-nv-2026-11-16",
  "january-furniture-show-birmingham-2027-01-24",
  "japan-build-tokyo-tokyo-2026-12-02",
  "japan-s-food-export-fair-tokyo-2026-11-11",
  "jck-show-las-vegas-las-vegas-nv-2027-06-04",
  "jis-fall-miami-fl-2026-10-16",
  "jis-spring-miami-fl-2027-03-07",
  "jlc-live-new-england-providence-ri-2027-03-19",
  "journee-du-metal-namur-2026-12-03",
  "journees-des-collections-jardin-marseille-2027-03-23",
  "kbis-kitchen-and-bath-industry-show-las-vegas-nv-2027-02-02",
  "kisan-agri-show-pune-pune-2026-12-09",
  "kpa-bad-salzuflen-bad-salzuflen-2027-06-01",
  "kpa-ulm-ulm-2027-02-24",
  "lab-innovations-birmingham-2026-11-04",
  "lamma-birmingham-2027-01-20",
  "las-vegas-licensing-expo-las-vegas-nv-2027-05-25",
  "las-vegas-souvenir-and-resort-gift-show-las-vegas-nv-2026-10-06",
  "le-salon-des-micro-entreprises-paris-2026-10-12",
  "lifestyle-week-japan-tokyo-tokyo-2026-10-07",
  "ifco-istanbul-fashion-connection-istanbul-2026-08-19",
  "live-design-international-ldi-las-vegas-nv-2026-12-02",
  "load-up-north-boden-2026-08-27",
  "logistic-and-industrial-build-madrid-madrid-2026-11-11",
  "logistics-and-automation-madrid-madrid-2026-11-11",
  "logistics-and-automation-stockholm-stockholm-2026-10-01",
  "logistics-and-automation-zurich-zurich-2027-01-27",
  "london-book-fair-london-2027-03-16",
  "london-vet-show-london-2026-11-19",
  "maghreb-pharma-expo-algiers-2027-04-27",
  "maintenance-antwerp-antwerp-2027-03-17",
  "maintenance-dortmund-dortmund-2027-02-24",
  "maintenance-schweiz-zurich-2026-08-26",
  "maktek-eurasia-istanbul-2026-09-28",
  "manufacturing-world-fukuoka-fukuoka-2026-12-02",
  "manufacturing-world-nagoya-nagoya-2027-04-07",
  "manufacturing-world-osaka-osaka-2026-10-07",
  "maritime-industry-gorinchem-gorinchem-2027-06-01",
  "marmomac-verona-2026-09-22",
  "maryland-fall-home-and-garden-craft-show-timonium-md-2026-10-16",
  "masters-expo-amsterdam-2026-12-10",
  "md-and-m-east-new-york-ny-2027-05-19",
  "md-and-m-midwest-minneapolis-mn-2026-10-28",
  "medevice-boston-boston-ma-2026-08-26",
  "medevice-silicon-valley-santa-clara-ca-2026-11-18",
  "medica-dusseldorf-2026-11-16",
  "medical-japan-tokyo-chiba-2026-10-07",
  "melbourne-home-show-melbourne-2027-04-01",
  "adhesion-and-bonding-expo-tokyo-chiba-2026-09-30",
  "metalcon-international-orlando-fl-2026-10-07",
  "advanced-manufacturing-madrid-madrid-2026-11-04",
  "metavak-gorinchem-gorinchem-2026-10-06",
  "meteorological-technology-world-expo-europe-amsterdam-2026-10-06",
  "metstrade-amsterdam-2026-11-17",
  "middle-east-coatings-show-dubai-2026-09-28",
  "middle-east-energy-dubai-dubai-2026-09-01",
  "mieux-vivre-expo-la-roche-sur-foron-2026-10-29",
];

/**
 * Events #402–#500 contact discovery (2026-12-23): same rule as BATCH_100_EVENTS.
 * #415 shares #416's exhibitor list and #457 shares #455's; #463 and #484 have no CRM exhibitor list.
 */
const BATCH_500_EVENTS = [
  "cphi-india-new-delhi-2026-11-23",
  "mind-body-spirit-festival-melbourne-melbourne-2026-11-13",
  "mind-body-spirit-festival-sydney-sydney-2026-10-08",
  "mining-metals-uzbekistan-tashkent-2026-10-27",
  "mode-heim-handwerk-essen-2026-11-05",
  "modellbahn-friedrichshafen-2026-10-30",
  "modern-day-marine-military-exposition-washington-d-c-2027-04-13",
  "moncton-boat-and-sportsmen-show-moncton-nb-2027-04-09",
  "moncton-boat-show-moncton-nb-2027-04-09",
  "montreal-national-home-show-montreal-qc-2027-03-11",
  "moscow-international-investment-show-moscow-2026-10-09",
  "moscow-international-property-show-moscow-2026-11-13",
  "motek-stuttgart-2026-10-06",
  "mspo-kielce-2026-09-08",
  "nab-show-las-vegas-nv-2027-04-04",
  "namm-show-anaheim-ca-2027-01-28",
  "national-cyber-security-show-birmingham-2027-04-27",
  "natura-bio-lille-2026-11-27",
  "nb-sportsmen-show-moncton-nb-2027-04-09",
  "nepcon-japan-nagoya-nagoya-2026-11-25",
  "newtopia-now-denver-co-2026-08-19",
  "normandy-horse-meet-up-deauville-2026-09-16",
  "northwest-sportshow-minneapolis-mn-2027-03-11",
  "novafleur-reims-2026-10-04",
  "nra-show-chicago-il-2027-05-23",
  "ob-art-paris-paris-2026-11-20",
  "obra-blanca-expo-mexico-city-2026-10-13",
  "occupational-therapy-show-birmingham-2026-11-25",
  "ocean-city-resort-gift-expo-ocean-city-md-2026-11-15",
  "one-of-kind-show-and-sale-toronto-on-2026-11-27",
  "ottawa-boat-and-outdoors-show-ottawa-on-2027-02-18",
  "ottawa-home-and-garden-show-ottawa-on-2027-03-18",
  "overland-expo-east-arrington-va-2026-10-23",
  "pacific-marine-expo-seattle-wa-2026-11-19",
  "pacific-northwest-sportsmen-s-show-portland-or-2027-02-17-13705",
  "pack-expo-southeast-atlanta-ga-2027-04-12",
  "packaging-innovations-birmingham-empack-birmingham-2027-02-24",
  "packaging-premiere-and-pcd-milan-milan-2027-05-18",
  "packinno-guangzhou-2027-03-04",
  "parcel-post-expo-london-2026-09-23",
  "paris-nautic-show-paris-2026-11-25",
  "paris-packaging-week-paris-2027-02-03",
  "patrimonia-lyon-2026-09-30",
  "pei-provincial-home-show-charlottetown-pe-2027-03-05",
  "performance-days-munich-munich-2026-10-13",
  "performance-racing-industry-show-indianapolis-in-2026-12-10",
  "personal-and-chef-stockholm-stockholm-2027-02-09",
  "pest-protect-frankfurt-2027-02-17",
  "pet-fair-south-china-shenzhen-2026-12-01",
  "pga-merchandise-show-and-convention-orlando-fl-2027-01-26",
  "pharmaconex-cairo-2026-09-01",
  "pharmagora-plus-paris-2027-03-13",
  "plast-eurasia-istanbul-2026-12-02",
  "plastteknik-nordic-malmo-2027-05-12",
  "pmg-promogift-madrid-2027-01-12",
  "portland-boat-show-portland-or-2027-01-13",
  "powder-and-bulk-solids-rosemont-il-2027-04-27",
  "power-gen-international-salt-lake-city-ut-2027-01-18",
  "printing-south-china-guangzhou-2027-03-04",
  "professional-motorsport-world-expo-cologne-2026-11-10",
  "propak-cape-cape-town-2026-10-27",
  "prosweets-cologne-cologne-2027-01-31",
  "ptsb-ideal-home-show-dublin-2026-10-16",
  "pumps-and-valves-dortmund-dortmund-2027-02-24",
  "punto-di-incontro-pordenone-2026-11-11",
  "rdh-under-one-roof-2027-07-01",
  "real-estate-fair-st-petersburg-st-petersburg-2026-09-04",
  "recreatie-vakbeurs-hardenberg-2026-11-17",
  "reeduca-paris-paris-2026-09-17",
  "rehacare-international-dusseldorf-2026-09-23",
  "restructura-torino-2026-11-12",
  "retail-supply-chain-logistics-expo-uk-london-2026-11-11",
  "retail-technology-show-london-2027-04-21",
  "retail-s-big-show-nrf-annual-convention-and-expo-new-york-ny-2027-01-10",
  "retrain-expo-london-london-2026-11-11",
  "retro-motor-show-poznan-2026-09-18",
  "reva-ghent-2027-04-15",
  "rundvee-and-mechanisatie-vakdagen-rmv-gorinchem-gorinchem-2026-11-24",
  "safety-and-security-asia-singapore-2026-11-10",
  "sahara-cairo-2026-09-22",
  "saint-hyacinthe-outdoor-hunting-fishing-and-camping-show-saint-hyacinthe-qc-2027-02-19",
  "saint-john-home-show-saint-john-nb-2027-03-12",
  "salon-atlantica-niort-2026-10-06",
  "salon-de-l-industrie-et-de-la-sous-traitance-grand-ouest-nantes-2026-10-06",
  "salon-des-maires-et-des-collectivites-locales-paris-2026-11-24",
  "salon-du-bon-paris-2026-11-06",
  "salon-habitat-d-ales-ales-2026-09-25",
  "salon-habitat-de-nimes-nimes-2026-09-11",
  "salon-international-de-l-automobile-de-montreal-montreal-qc-2027-01-01",
  "salon-look-internacional-madrid-2026-10-30",
  "salon-maisons-et-renovation-d-ottawa-ottawa-on-2027-01-28",
  "salon-plein-air-chasse-et-peche-saint-hyacinthe-qc-2027-02-19",
  "salon-rh-suisse-lausanne-2026-10-07",
  "salon-vin-et-terroirs-toulouse-2026-10-30",
];

/** Events #501–#636 (contact discovery started 2026-12-23): same icon rules as the earlier batches. */
const BATCH_636_EVENTS = [
  "salon-vivre-autrement-paris-2027-03-01",
  "saltex-birmingham-2026-11-11",
  "saveurs-and-metiers-namur-namur-2027-01-31",
  "scotland-s-trade-fair-glasgow-2027-01-24",
  "scs-formulate-coventry-2026-11-10",
  "seafood-expo-asia-singapore-2026-09-02",
  "seatrade-cruise-med-las-palmas-de-gran-canaria-2026-09-23",
  "seatrade-maritime-crew-connect-global-manila-2026-10-20",
  "seawork-southampton-2027-06-15",
  "securex-uzbekistan-tashkent-2026-11-10",
  "security-cleared-expo-london-london-2026-10-27",
  "security-essen-essen-2026-09-22",
  "sett-namur-namur-2027-02-18",
  "sett-stockholm-stockholm-2027-04-06",
  "silicone-expo-europe-amsterdam-2027-03-09",
  "simi-paris-paris-2026-12-08",
  "sinaa-expo-industries-algiers-2026-12-01",
  "sino-label-guangzhou-2027-03-04",
  "sino-pack-guangzhou-2027-03-04",
  "slats-sports-licensing-and-tailgate-show-las-vegas-nv-2027-01-20",
  "solids-antwerp-antwerp-2026-10-21",
  "southern-farm-show-raleigh-nc-2027-02-03",
  "spatex-coventry-2027-02-02",
  "spexa-space-business-expo-tokyo-2027-05-12",
  "spi-screen-print-innovations-essen-2027-06-15",
  "sports-licensing-and-tailgate-show-las-vegas-nv-2027-01-20",
  "spring-fair-birmingham-2027-02-07",
  "spring-ideal-home-show-halifax-ns-2027-04-02",
  "stocexpo-europe-rotterdam-2027-03-09",
  "subsea-tieback-forum-san-antonio-tx-2027-02-16",
  "suisse-caravan-salon-bern-2026-10-22",
  "suppliers-day-new-york-ny-2027-06-08",
  "supply-chain-event-paris-2026-12-01",
  "supplyside-global-las-vegas-nv-2026-10-26",
  "sweets-and-snacks-expo-indianapolis-in-2027-05-18",
  "taiwan-smart-agriweek-taipei-2026-09-08",
  "tech-show-paris-paris-2026-11-18",
  "tech-week-singapore-singapore-2026-09-29",
  "technology-and-logistics-expo-and-b2b-meetings-sibiu-2026-09-24",
  "testing-expo-china-automotive-shanghai-2026-08-26",
  "texas-restaurant-association-marketplace-san-antonio-tx-2027-07-11",
  "textiles-recycling-expo-eu-brussels-2027-06-16",
  "textiles-recycling-expo-usa-charlotte-nc-2027-04-07",
  "tfwa-world-exhibition-and-conference-cannes-2026-09-27",
  "thailand-international-motor-expo-bangkok-2026-12-02",
  "the-battery-show-north-america-detroit-mi-2026-10-06",
  "the-big-5-construct-kenya-nairobi-2026-11-04",
  "big-5-global-dubai-2026-11-23",
  "the-brisbane-home-show-brisbane-2027-03-01",
  "the-british-tunnelling-society-conference-and-exhibition-london-2026-10-06",
  "the-buildings-show-toronto-on-2026-12-02",
  "the-business-show-london-2026-11-11",
  "the-cake-and-bake-show-london-2026-11-26",
  "the-croptec-show-birmingham-2027-01-20",
  "the-emergency-services-show-birmingham-2026-09-16",
  "safety-and-security-asia-singapore-2026-11-10",
  "the-food-service-conference-monterey-ca-2027-07-29",
  "the-health-and-safety-event-birmingham-2027-04-27",
  "the-international-surface-event-tise-west-las-vegas-nv-2027-02-01",
  "the-joco-home-remodeling-show-overland-park-ks-2026-10-23",
  "the-luxury-travel-fair-london-2026-11-05",
  "the-national-home-show-montreal-montreal-qc-2027-03-11",
  "the-perth-home-show-perth-2027-07-02",
  "the-retail-quarter-sydney-sydney-2027-02-20",
  "the-security-event-birmingham-2027-04-27",
  "the-smoky-mountain-gift-show-gatlinburg-tn-2026-11-04",
  "the-stich-festival-london-2027-03-18",
  "the-sydney-home-show-sydney-2026-10-09",
  "therapy-expo-birmingham-2026-11-25",
  "tier-and-technik-st-gallen-2027-02-25",
  "tif-thessaloniki-international-fair-thessaloniki-2026-09-05",
  "toc-container-supply-chain-americas-cartagena-2026-10-20",
  "top-flotillas-playa-del-carmen-2026-09-01",
  "toronto-sportsmen-s-show-mississauga-on-2027-03-18",
  "tour-salon-poznan-2026-10-16",
  "hol-expo-kielce-2026-10-14",
  "translogistica-uzbekistan-tashkent-2026-11-10",
  "africa-com-cape-town-2026-11-16",
  "uk-construction-week-ukcw-birmingham-birmingham-2026-09-29",
  "uk-metal-events-birmingham-2026-11-04",
  "uz-e-techexpo-tashkent-2026-11-11",
  "uzfood-tashkent-2027-04-13",
  "valve-world-expo-dusseldorf-2026-12-01",
  "verticon-anaheim-ca-2027-03-15",
  "growtech-middle-east-dubai-2026-09-08",
  "vinexpo-asia-hong-kong-2027-06-08",
  "visualize-expo-gorinchem-2027-03-23",
  "vitafoods-asia-bangkok-2026-09-02",
  "viv-africa-kigali-2026-10-07",
  "wac-world-adhesive-and-sealant-conference-london-2026-09-16",
  "washington-sportsmen-s-show-puyallup-wa-2027-02-03",
  "waste-expo-las-vegas-nv-2027-05-03",
  "wbe-world-battery-industry-expo-guangzhou-2026-09-16",
  "wbwe-world-bulk-wine-exhibition-amsterdam-amsterdam-2026-11-30",
  "weftec-new-orleans-la-2026-09-26",
  "white-label-expo-world-expo-usa-new-york-new-york-ny-2026-09-30",
  "propak-cape-cape-town-2026-10-27",
  "wine-paris-paris-2027-02-15",
  "winnipeg-home-garden-show-winnipeg-mb-2027-04-08",
  "winterfair-hardengerg-hardenberg-2026-11-06",
  "wmf-china-international-furniture-machinery-and-woodworking-machinery-fair-shanghai-shanghai-2026-09-05",
  "woodtech-istanbul-istanbul-2026-10-22",
  "worksafe-antwerp-antwerp-2027-03-17",
  "worksafe-namur-namur-2026-11-26",
  "world-ag-expo-tulare-ca-2027-02-09",
  "world-art-dubai-dubai-2026-11-19",
  "world-future-energy-summit-abu-dhabi-2027-01-12",
  "world-of-concrete-las-vegas-nv-2027-01-19",
  "world-smart-energy-week-osaka-osaka-2026-11-18",
  "world-travel-catering-and-onboard-services-expo-hamburg-2027-04-06",
  "world-travel-market-latin-america-sao-paulo-2027-04-13",
  "wtm-world-travel-market-london-2026-11-03",
  "wtm-latin-america-sao-paulo-2027-04-13",
  "wwett-show-indianapolis-in-2027-02-22",
  "zhejiang-export-fair-fair-osaka-osaka-2026-09-09",
  "zoomark-international-bologna-2027-05-11",
  "zuchex-istanbul-istanbul-2026-09-09",
];

/** Events #41–#88 whose tabs were empty until the 2026-12-25 pass: same icon rules as the earlier batches. */
const BATCH_141_EVENTS = [
  "aquatech-mexico-mexico-city-2026-09-01",
  "aquatherm-tashkent-exhibition-tashkent-2026-10-06",
  "architect-bangkok-2027-04-27",
  "art-to-play-nantes-2026-11-14",
  "ascend-washington-d-c-2027-05-18",
  "atlanta-home-show-atlanta-ga-2027-03-12",
  "ausrail-plus-brisbane-2026-11-23",
  "autotech-egypt-cairo-2026-10-09",
  "bakkersvak-and-ijs-vak-gorinchem-2027-03-07",
  "batimat-paris-2026-09-28",
  "bau-energie-messe-bern-2026-11-05",
  "bauen-and-modernisieren-zurich-zurich-2026-09-17",
  "bbc-good-food-show-winter-birmingham-2026-11-26",
  "bienal-internacional-do-livro-de-sao-paulo-sao-paulo-2026-09-04",
  "bio-philadelphia-pa-2027-06-07",
  "biomedevice-silicon-valley-santa-clara-ca-2026-11-18",
  "bioplus-interphex-korea-seoul-2026-10-28",
  "build-show-live-san-antonio-tx-2026-09-11",
  "caffe-culture-show-london-2026-09-29",
  "calgary-boat-and-outdoors-show-calgary-ab-2027-02-19",
  "calgary-boat-and-outdoors-show-calgary-ab-2027-02-19-31416",
  "camperbeurs-hardenberg-hardenberg-2026-09-18",
  "camx-atlanta-ga-2026-09-21",
  "canadian-concrete-expo-toronto-on-2027-02-10",
  "canadian-dairy-xpo-stratford-on-2027-04-07",
  "canadian-western-agribition-regina-sk-2026-11-23",
  "caravans-salon-poznan-2026-10-15",
  "carbon-capture-canada-edmonton-ab-2026-09-15",
];

/** The 25 trade-show events (2027 editions) completed on 2026-12-25: same icon rules as the earlier batches. */
const BATCH_25_EVENTS = [
  "advanced-textiles-expo-baltimore-md-2027-10-26",
  "afbouw-vakdagen-gorinchem-2027-11-10",
  "age-australasian-gaming-expo-sydney-2027-08-10",
  "aqua-suisse-zurich-2027-12-01",
  "aqua-therm-tashkent-tashkent-2027-10-05",
  "aquatherm-tashkent-exhibition-tashkent-2027-10-05",
  "artibat-rennes-2027-10-20",
  "build-show-live-houston-tx-2027-10-21",
  "cmts-canadian-manufacturing-technology-show-toronto-on-2027-09-27",
  "fi-asia-thailand-bangkok-2027-09-01",
  "franchising-and-business-opportunities-expo-melbourne-melbourne-2027-08-07",
  "greenbuild-expo-chicago-il-2027-10-19",
  "incoda-gorinchem-2027-10-04",
  "incoda-interieur-collectie-dagen-gorinchem-2027-10-04",
  "interlift-nuremberg-2027-10-12",
  "m-r-rotterdam-rotterdam-2027-10-06",
  "md-and-m-midwest-minneapolis-mn-2027-10-27",
  "metalurgia-joinville-sc-2027-09-21",
  "pack-expo-las-vegas-las-vegas-nv-2027-09-27",
  "plastex-uzbekistan-tashkent-2027-09-21",
  "pumps-and-valves-zurich-zurich-2027-12-01",
  "solids-dortmund-dortmund-2027-12-01",
  "solids-rotterdam-rotterdam-2027-10-06",
  "start-your-own-business-expo-melbourne-melbourne-2027-08-07",
  "tubotech-sao-paulo-2027-10-27",
];

/** Events whose paper-plane is the mailto: action for every contact with an email. */
const PAPER_PLANE_MAILTO_EVENTS = new Set([...BATCH_60_EVENTS, ...BATCH_100_EVENTS, ...BATCH_309_EVENTS, ...BATCH_401_EVENTS, ...BATCH_500_EVENTS, ...BATCH_636_EVENTS, ...BATCH_141_EVENTS, ...BATCH_25_EVENTS]);

/** Events whose Company LinkedIn column keeps its logo (inert) on rows without a company page. */
const ALWAYS_SHOW_COMPANY_ICON_EVENTS = new Set([...BATCH_100_EVENTS, ...BATCH_309_EVENTS, ...BATCH_401_EVENTS, ...BATCH_500_EVENTS, ...BATCH_636_EVENTS, ...BATCH_141_EVENTS, ...BATCH_25_EVENTS]);

export function alwaysShowCompanyIcon(eventSlug?: string | null): boolean {
  return !!eventSlug && ALWAYS_SHOW_COMPANY_ICON_EVENTS.has(eventSlug);
}

const ALWAYS_SHOW_CONTACT_ICONS_EVENTS = new Set([
  ...BATCH_60_EVENTS,
  ...BATCH_100_EVENTS,
  ...BATCH_309_EVENTS,
  ...BATCH_401_EVENTS,
  ...BATCH_500_EVENTS,
  ...BATCH_636_EVENTS,
  ...BATCH_141_EVENTS,
  ...BATCH_25_EVENTS,
  "100-technobuild-yekaterinburg-2026-09-29",
  "aaos-annual-meeting-las-vegas-nv-2027-03-03",
  // Batch-50 contact discovery (2026-12-14): the 20 events whose People tabs
  // received contacts. Their tabs hold only that batch's 1,885 contacts.
  "aquatech-amsterdam-amsterdam-2027-03-09",
  "asphaltica-world-bologna-2026-10-07",
  "automotive-testing-expo-north-america-novi-mi-2026-10-27",
  "automotive-testing-expo-china-shanghai-2026-08-26",
  "batireno-energie-and-habitat-namur-namur-2026-10-10",
  "baumag-baumaschinen-messe-lucerne-2027-01-21",
  "beijing-infocomm-china-beijing-2027-04-14",
  "big-5-global-dubai-2026-11-23",
  "big-data-and-ai-world-paris-paris-2026-11-18",
  "bondexpo-stuttgart-2026-10-06",
  "brazil-windpower-sao-paulo-2026-10-27",
  "british-dental-conference-and-dentistry-show-birmingham-2027-05-14",
  "buildex-alberta-calgary-ab-2026-10-21",
  "buildex-vancouver-vancouver-bc-2027-02-10",
  "cabsat-dubai-2026-10-05",
  "cam-eurasia-glass-istanbul-2026-11-21",
  "canterbury-home-show-christchurch-2026-10-16",
  "caravan-salon-dusseldorf-dusseldorf-2026-08-28",
  "carbon-capture-technology-conference-and-expo-europe-hamburg-2026-10-20",
  "cardiovascular-professional-care-london-2026-10-20",
]);

export function alwaysShowContactIcons(
  domain: string | null,
  companyName?: string | null,
  exhibitorId?: string | null,
  eventSlug?: string | null
): boolean {
  if (eventSlug && ALWAYS_SHOW_CONTACT_ICONS_EVENTS.has(eventSlug)) return true;
  const key = resolveContactKey(domain, companyName, exhibitorId);
  return key ? ALWAYS_SHOW_CONTACT_ICONS.has(key) : false;
}

/**
 * The imported list for a company domain, or null when none was imported.
 *
 * The directory's named contact is folded in rather than shown twice: when the
 * same person is already in the sheet, only the fields the sheet left empty
 * (email, phone, personal LinkedIn) are filled from the directory — the sheet's
 * own values, including job title, are never overwritten. When the directory
 * contact is not in the sheet, they are appended so no known contact is lost.
 * The company LinkedIn is company-level, so it fills every row that lacks one.
 */
export function getCompanyContacts(
  domain: string | null,
  directory?: DirectoryContact | null,
  /**
   * Contacts stored elsewhere (e.g. Prospeo imports in the ExhibitorContact
   * table), appended after the file's list. A person already in the file —
   * same LinkedIn profile, else same name — is not added twice.
   */
  extraContacts: CompanyContact[] = []
): CompanyContact[] | null {
  // Stored contacts are enough on their own: an exhibitor with no website
  // (29 AAOS and 3 TECHNOBUILD exhibitors) is keyed by its id, so its People
  // tab is shown instead of being dropped for want of a domain. The id key
  // matches no contact file or override, so nothing else is attached.
  const key =
    resolveContactKey(domain, directory?.companyName, directory?.id) ??
    (extraContacts.length
      ? domain?.toLowerCase() ?? (directory?.id ? `exhibitor:${directory.id}` : null)
      : null);
  if (!key) return null;
  const file = CONTACT_FILES[key];
  if (!file && extraContacts.length === 0) return null;
  domain = key;

  const contacts = (file?.contacts ?? []).map((contact) => ({ ...contact }));
  for (const extra of extraContacts) {
    const extraLinkedIn = linkedInKey(extra.personLinkedInUrl);
    const already = contacts.some(
      (contact) =>
        (extraLinkedIn && linkedInKey(contact.personLinkedInUrl) === extraLinkedIn) ||
        nameKey(contact.fullName) === nameKey(extra.fullName)
    );
    if (!already) contacts.push({ ...extra });
  }
  const companyLinkedIn = directory?.companyLinkedInUrl?.trim() || null;

  const directoryName = [directory?.firstName, directory?.lastName]
    .filter((part) => !blank(part))
    .join(" ")
    .trim();

  if (directory && directoryName) {
    // The directory's personal LinkedIn, but only if it plausibly belongs to
    // this person — Cosafe's record pairs "Jonas Strandell" with
    // /in/joakim-genetay-…, which would send his icon to someone else.
    const ownLinkedInUrl = linkedInBelongsTo(directory.personLinkedInUrl, directory.firstName, directory.lastName)
      ? directory.personLinkedInUrl!.trim()
      : null;
    // Same person if the LinkedIn profile matches (names differ: the directory
    // has "Kasper Duncker", the sheet "Kasper Duncker Würtz"), else by name.
    const directoryLinkedIn = linkedInKey(ownLinkedInUrl);
    // Last resort: same first name AND same job title (the AB Studios sheet has
    // "Zoe Kurtz", the directory "Zoe Ballin", both Director of Sales and
    // Marketing) — only when exactly one sheet row qualifies.
    const directoryFirst = directory.firstName ? nameKey(directory.firstName) : "";
    const directoryTitle = directory.designation ? nameKey(directory.designation) : "";
    const byFirstNameAndTitle =
      directoryFirst && directoryTitle
        ? contacts.filter(
            (contact) =>
              nameKey(contact.fullName.split(/\s+/)[0] ?? "") === directoryFirst &&
              !!contact.jobTitle &&
              nameKey(contact.jobTitle) === directoryTitle
          )
        : [];
    const existing =
      (directoryLinkedIn &&
        contacts.find((contact) => linkedInKey(contact.personLinkedInUrl) === directoryLinkedIn)) ||
      contacts.find((contact) => nameKey(contact.fullName) === nameKey(directoryName)) ||
      (byFirstNameAndTitle.length === 1 ? byFirstNameAndTitle[0] : undefined);
    if (existing) {
      if (blank(existing.email)) existing.email = directory.email?.trim() || null;
      if (blank(existing.mobile)) existing.mobile = directory.phone?.trim() || null;
      if (blank(existing.personLinkedInUrl)) existing.personLinkedInUrl = ownLinkedInUrl;
    } else {
      contacts.push({
        fullName: directoryName,
        company: directory.companyName,
        jobTitle: directory.designation?.trim() || null,
        email: directory.email?.trim() || null,
        mobile: directory.phone?.trim() || null,
        country: directory.country?.trim() || null,
        personLinkedInUrl: ownLinkedInUrl,
        companyLinkedInUrl: null,
      });
    }
  }

  if (companyLinkedIn) {
    for (const contact of contacts) {
      if (blank(contact.companyLinkedInUrl)) contact.companyLinkedInUrl = companyLinkedIn;
    }
  }

  const mobileOverride = MOBILE_OVERRIDES[domain.toLowerCase()];
  if (mobileOverride) {
    for (const contact of contacts) contact.mobile = mobileOverride;
  }

  const companyOverride = COMPANY_NAME_OVERRIDES[domain.toLowerCase()];
  if (companyOverride) {
    for (const contact of contacts) contact.company = companyOverride;
  }

  if (
    PAPER_PLANE_MAILTO.has(domain.toLowerCase()) ||
    (directory?.eventSlug && PAPER_PLANE_MAILTO_EVENTS.has(directory.eventSlug))
  ) {
    for (const contact of contacts) {
      if (blank(contact.messagingUrl) && !blank(contact.email)) {
        contact.messagingUrl = `mailto:${contact.email!.trim()}`;
      }
    }
  }

  return contacts;
}
