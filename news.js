// Scores a headline for one market: 1 good, -1 bad, 0 neither. It reads price words, it does not understand the story.
const SUBJECT = {
  BTC: /\b(bitcoin|btc|crypto)\b/i,
  NIFTY: /nifty|sensex|\bindian? (stocks?|shares?|equit\w+|market)|stock market|\bfiis?\b|\bfpis?\b|d-street|dalal/i,
  CRUDE: /\b(oil|crude|brent|wti|opec|petroleum)\b/i,
};
SUBJECT.SENSEX = SUBJECT.NIFTY;
SUBJECT.BANKNIFTY = /\bbank(s|ing)?\b|\blenders?\b|\bhdfc\b|\bicici\b|\bsbi\b|\bkotak\b/i;
const GOOD = /\b(gain(s|ed)?|ris(e|es|ing)|rose|rall(y|ies|ied)|rebound(s|ed)?|recover(s|ed|y)?|reclaims?|surg(e|es|ed|ing)|soar(s|ed)?|jump(s|ed)?|climb(s|ed)?|advanc(es|ed)|higher|up|record high|bull(s|ish)?|inflows?|buys?|buying|boom|optimism|strong(er)?|strengthens?|upgrade[sd]?|triples|doubles|spikes?|pours?|outperforms?)\b/gi;
const BAD = /\b(fall(s|ing)?|fell|slip(s|ped)?|dip(s|ped)?|drop(s|ped)?|declin(e|es|ed|ing)|sink(s|ing)?|sank|slid(e|es|ing)?|tumbl(e|es|ed)|crash(es|ed)?|plung(e|es|ed)|slump(s|ed)?|lower|down|loss(es)?|lose[sn]?|bear(s|ish)?|outflows?|withdraw(s|n)?|sell-?off|sells?|selling|mayhem|fears?|worr(y|ies)|pain|weak(er|ens)?|pares|penalty|breach|hack(ed)?|retreats?|pinch|caution|glut|downgrade[sd]?|worst|weighs?|drags?|dents?|uncertain(ty)?|weakness)\b/gi;

function mood(title, market) {
  // Judge the part of the headline that names this market: "Bitcoin holds as chip stocks fall" is not bad for Bitcoin.
  const parts = title.split(/\s+(?:as|after|amid|despite|while|but|even|on|ahead of)\s+|[;:|?]\s*/i);
  const about = parts.filter(p => SUBJECT[market].test(p)).join('. ');
  // more oil in storage pushes the price down, less pushes it up
  if (market === 'CRUDE' && /inventor|stockpile|output|production|supply/i.test(about)) return -Math.sign(count(about));
  return Math.sign(count(about));
}
const count = s => (s.match(GOOD) || []).length - (s.match(BAD) || []).length;

// World events and which way each usually pushes a market. push: effect when the event is "on"; "off" is the reverse.
// These are common rules of thumb, not measured results.
const INDEX = m => ['NIFTY', 'BANKNIFTY', 'SENSEX'].includes(m);
const RISING = '(spike|surge|jump|ris(e|es|ing)|rose|climb|soar|higher|rall|rebound|gain)', FALLING = '(fall|fell|drop|slip|slid|dip|declin|sink|sank|tumbl|plung|slump|lower|lose|loss|eas(e|es|ing)|cool)';
const near = (a, b) => new RegExp(`\\b(${a})\\b[^,;:|]{0,40}\\b${b}|\\b${b}[a-z]*\\b[^,;:|]{0,12}\\b(${a})\\b`, 'i');
const EVENTS = [
  { on: 'Middle East tension is high', off: 'Middle East tension is easing',
    isOn: /(iran|hormuz|israel|houthi|gulf|tanker|red sea).*(attack|strikes?\b|war\b|hit\b|ablaze|missile|blockade|seiz|sanction)|(attack|strikes?\b|war\b|blockade|sanction).*(iran|hormuz|israel|houthi|red sea)/i,
    isOff: /\bno iran (attack|strike)|(\bno (immediate|plan)|rules out|ceasefire|truce|peace (deal|talks|plan)|de-?escalat|reopen).*(iran|hormuz|israel|gaza|houthi|red sea)|(iran|hormuz|israel|gaza|houthi|red sea).*(ceasefire|truce|peace (deal|talks|plan)|de-?escalat|reopen)/i,
    push: { CRUDE: 1, BTC: -1, INDEX: -1 }, why: { CRUDE: 'oil supply is at risk', BTC: 'investors avoid risk', INDEX: 'costlier oil and nervous investors' } },
  { on: 'Oil prices are rising', off: 'Oil prices are falling', isOn: near('oil|crude|brent', RISING), isOff: near('oil|crude|brent', FALLING),
    push: { INDEX: -1 }, why: { INDEX: 'India imports most of its oil' } },
  { on: 'More oil supply', off: 'Less oil supply', isOn: /(inventor|stockpile|output|production|exports?|supply).*(gain|rise|build|high|jump|boost|surplus|glut)|opec\S*[^,;]*(raise|boost|increase|loses)/i,
    isOff: /(inventor|stockpile|output|production|supply).*(fall|draw|drop|cut|disrupt)|opec\S*[^,;]*(cut|curb|extend)/i, only: /oil|crude|petroleum|opec|barrel/i,
    push: { CRUDE: -1, INDEX: 1 }, why: { CRUDE: 'extra supply lowers the price', INDEX: 'cheaper oil helps India' } },
  { on: 'US interest rates or yields are rising', off: 'US interest rates or yields are falling',
    isOn: /\b(fed|fomc)\b[^,;:]*\b(hikes?|raises?|hawkish)|(us|treasury|bond) yields?[^,;:]*\b(rise|jump|climb|surge|higher)|(higher|elevated|rising) (us |bond |treasury )*yields|us inflation[^,;:]*\b(hot|rises|jumps|accelerat)/i,
    isOff: /\b(fed|fomc)\b[^,;:]*\b(cuts?|dovish)|(us|treasury|bond) yields?[^,;:]*\b(fall|drop|slip|ease)|us inflation (data )?(cools|eases|slows|falls)\b/i,
    push: { BTC: -1, INDEX: -1, CRUDE: -1 }, why: { BTC: 'safe returns pull money from risky assets', INDEX: 'foreign money moves back to the US', CRUDE: 'dearer money slows demand' } },
  { on: 'The US dollar is strong', off: 'The US dollar is weak', isOn: /\b(firm|strong(er)?|rising) dollar|dollar[^,;:]*\b(rises|gains|climbs|jumps|high\b|strengthens)/i, isOff: /\bweak(er)? dollar|dollar[^,;:]*\b(falls|slips|drops|weakens|low\b)/i,
    push: { BTC: -1, INDEX: -1, CRUDE: -1 }, why: { BTC: 'Bitcoin is priced in dollars', INDEX: 'foreign investors tend to leave', CRUDE: 'oil gets dearer for other countries' } },
  { on: 'Global and tech shares are rising', off: 'Global and tech shares are falling', isOn: near('tech stocks?|chip stocks?|asian stocks?|wall street|nasdaq|s&p 500|world shares|global stocks?|european stocks?', RISING), isOff: near('tech stocks?|chip stocks?|asian stocks?|wall street|nasdaq|world shares|global stocks?', '(' + FALLING.slice(1, -1) + '|churn)'),
    push: { BTC: 1, INDEX: 1, CRUDE: 1 }, why: { BTC: 'Bitcoin often moves with tech shares', INDEX: 'the mood spreads to Indian shares', CRUDE: 'hopes for growth lift demand' } },
  { on: 'Foreign investors are buying India', off: 'Foreign investors are selling India', isOn: /\b(fiis?|fpis?|foreign investors)\b[^,;:]*\b(buy|pour|pump|inflow|invest )/i, isOff: /\b(fiis?|fpis?|foreign investors|global funds)\b[^,;:]*\b(sell|sold|withdraw|pull|outflow|offload|retreat|exit)/i,
    push: { INDEX: 1 }, why: { INDEX: 'big foreign money moves the index' } },
  { on: 'The rupee is falling', off: 'The rupee is recovering', isOn: near('rupee', FALLING), isOff: near('rupee', '(ris(e|es|ing)|rose|gain|recover|strengthen|rebound)'),
    push: { INDEX: -1 }, why: { INDEX: 'foreign investors lose on the currency' } },
  { on: 'The RBI is raising rates', off: 'The RBI is cutting rates', isOn: /\brbi\b[^,;:]*\b(hikes?|raises?)\b/i, isOff: /\brbi\b[^,;:]*\b(cuts?|lowers?)\b/i,
    push: { INDEX: -1 }, why: { INDEX: 'loans get dearer for companies' } },
  { on: 'Money is flowing into Bitcoin funds', off: 'Money is leaving Bitcoin funds', isOn: /\betfs?\b[^;:]*\binflows?|(triples|doubles|buys)[^;:]*bitcoin buying/i, isOff: /\betfs?\b[^;:]*\boutflows?|pull[^;:]*\bfrom etfs?/i, only: /bitcoin|btc|crypto/i,
    push: { BTC: 1 }, why: { BTC: 'fund buying and selling moves the price' } },
];

// items: headlines newest first. Each event counts once however many papers report it, so repeats do not pile up.
function worldEffects(items, market) {
  const key = INDEX(market) ? 'INDEX' : market, out = [];
  for (const e of EVENTS) {
    if (!e.push[key]) continue;
    const off = [], on = [];
    for (const i of items) {
      if (e.only && !e.only.test(i.title)) continue;
      if (e.isOff.test(i.title)) off.push(i); else if (e.isOn.test(i.title)) on.push(i);
    }
    if (on.length === off.length) continue; // nothing reported, or reports disagree
    const isOn = on.length > off.length, found = isOn ? on : off;
    out.push({ name: isOn ? e.on : e.off, effect: isOn ? e.push[key] : -e.push[key], why: e.why[key], count: found.length, item: found[0] });
  }
  return out;
}
