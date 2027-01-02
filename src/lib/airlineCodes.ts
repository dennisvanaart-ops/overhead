/**
 * IATA airline designator (as printed on a ticket) → ICAO callsign prefix(es).
 *
 * ADS-B carries the ICAO callsign (KLM1234), a boarding pass the IATA flight
 * number (KL1234). Some airlines fly under several operating certificates;
 * those list every prefix and the tracker tries them in turn.
 */
const IATA_TO_ICAO: Record<string, string[]> = {
  // Nederland en België
  KL: ["KLM"], HV: ["TRA"], OR: ["TFL"], CD: ["CND"], MP: ["MPH"], SN: ["BEL"], TB: ["JAF"],
  // Europa
  AF: ["AFR"], BA: ["BAW"], LH: ["DLH"], U2: ["EJU", "EZY", "EZS"], FR: ["RYR", "RUK"], EW: ["EWG"],
  SK: ["SAS"], AY: ["FIN"], OS: ["AUA"], LX: ["SWR"], TP: ["TAP"], IB: ["IBE"], I2: ["IBS"], VY: ["VLG"],
  UX: ["AEA"], W6: ["WZZ", "WMT", "WUK"], W4: ["WMT"], A3: ["AEE"], TK: ["THY"], PC: ["PGT"], XQ: ["SXS"],
  XC: ["CAI"], LO: ["LOT"], FI: ["ICE"], EI: ["EIN"], VS: ["VIR"], AZ: ["ITY"], LG: ["LGL"], BT: ["BTI"],
  OU: ["CTN"], JU: ["ASL"], RO: ["ROT"], FB: ["LZB"], OK: ["CSA"], QS: ["TVS"], LS: ["EXS"], BY: ["TOM"],
  X3: ["TUI"], DE: ["CFG"], V7: ["VOE"], TO: ["TVF"], DY: ["NOZ", "NSZ"], D8: ["NSZ", "NOZ"], WF: ["WIF"],
  DX: ["DTR"], RC: ["FLI"], GL: ["GRL"], EN: ["DLA"], CL: ["CLH"], WK: ["EDW"], KM: ["KMM"], CY: ["CYP"],
  XK: ["CCM"], SS: ["CRL"], BF: ["FBU"], TX: ["FWI"], "0B": ["BLA"], J2: ["AHY"], KC: ["KZR"], HY: ["UZB"],
  // Midden-Oosten en Afrika
  EK: ["UAE"], QR: ["QTR"], EY: ["ETD"], FZ: ["FDB"], G9: ["ABY"], SV: ["SVA"], XY: ["KNE"], GF: ["GFA"],
  WY: ["OMA"], KU: ["KAC"], J9: ["JZR"], RJ: ["RJA"], ME: ["MEA"], LY: ["ELY"], MS: ["MSR"], AT: ["RAM"],
  TU: ["TAR"], AH: ["DAH"], ET: ["ETH"], KQ: ["KQA"], SA: ["SAA"], WB: ["RWD"], MK: ["MAU"], TC: ["ATC"],
  // Amerika
  AA: ["AAL"], DL: ["DAL"], UA: ["UAL"], AC: ["ACA"], WS: ["WJA"], TS: ["TSC"], AS: ["ASA"], B6: ["JBU"],
  WN: ["SWA"], NK: ["NKS"], F9: ["FFT"], HA: ["HAL"], AM: ["AMX"], CM: ["CMP"], AV: ["AVA"], LA: ["LAN"],
  G3: ["GLO"], AD: ["AZU"], AR: ["ARG"], PY: ["SLM"], BW: ["BWA"],
  // Azië en Oceanië
  SQ: ["SIA"], TR: ["TGW"], CX: ["CPA"], HX: ["CRK"], UO: ["HKE"], CA: ["CCA"], MU: ["CES"], CZ: ["CSN"],
  HU: ["CHH"], "3U": ["CSC"], MF: ["CXA"], HO: ["DKH"], "9C": ["CQH"], SC: ["CDG"], ZH: ["CSZ"], NX: ["AMU"],
  CI: ["CAL"], BR: ["EVA"], JL: ["JAL"], NH: ["ANA"], MM: ["APJ"], GK: ["JJP"], KE: ["KAL"], OZ: ["AAR"],
  "7C": ["JJA"], LJ: ["JNA"], TW: ["TWB"], BX: ["ABL"], ZE: ["ESR"], TG: ["THA"], PG: ["BKP"], FD: ["AIQ"],
  VN: ["HVN"], VJ: ["VJC"], QH: ["BAV"], MH: ["MAS"], AK: ["AXM"], D7: ["XAX"], GA: ["GIA"], BI: ["RBA"],
  PR: ["PAL"], "5J": ["CEB"], AI: ["AIC"], "6E": ["IGO"], SG: ["SEJ"], UL: ["ALK"], PK: ["PIA"], BG: ["BBC"],
  QF: ["QFA"], JQ: ["JST"], VA: ["VOZ"], NZ: ["ANZ"], FJ: ["FJI"], PX: ["ANG"],
  // Vracht
  CV: ["CLX"], "5X": ["UPS"], FX: ["FDX"], "5Y": ["GTI"], QY: ["BCS"], "3V": ["TAY"], RU: ["ABW"],
  K4: ["CKS"], PO: ["PAC"], CK: ["CKK"],
};

export function icaoPrefixesForIata(iata: string): string[] {
  return IATA_TO_ICAO[iata.trim().toUpperCase()] ?? [];
}
