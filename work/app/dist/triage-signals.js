// These signals route an enquiry for human review. They do not diagnose a cause.
// Normalise accents for detection while keeping the original message intact.
const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function injurySignal(value){
 const text=fold(value)
  .replace(/\b(?:burn(?:s|ed|t|ing)?)\s+out\b/g,' ')
  .replace(/\b(?:burnt|burned)\s+(?:out\s+)?(?:indicator|fuse|led|bulb|wire|motor|circuit|light)\b/g,' ')
  .replace(/\b(?:voyant|indicateur|fusible|moteur|ampoule)\s+(?:(?:a|est)\s+)?brulee?\b/g,' ');
 const matches=[
  ['French','Bleeding',/\b(?:saign(?:e\w*|ais|ait|ons|ant\w*)|sang|hemorragie)\b/],
  ['French','Burn',/\b(?:brul(?:e\w*|ure\w*|ant\w*|ait|ais)|ebouillant\w*)\b/],
  ['English','Bleeding',/\b(?:bleed(?:ing|s)?|bled|blood(?:y)?|ha?emorrhag\w*)\b/],
  ['English','Burn',/\b(?:burn(?:s|t|ed|ing)?|scald(?:ed|ing|s)?)\b/],
  ['English','Injury',/\b(?:hurt(?:s|ing)?|wound(?:ed|s)?|lacerat\w*|cut (?:my|his|her|our|their|the) (?:finger|hand|arm|leg|mouth|skin|lip)s?)\b/],
  ['French','Injury',/\b(?:bless\w*|coupure\w*|(?:me|se|s['’]est|suis|est) coupe\w*|plaie|douleur\w*)\b/]
 ];
 const match=matches.find(([, ,pattern])=>pattern.test(text));
 return match?{language:match[0],signal:match[1]}:null;
}
export function safetyEvidence(t,m){
 const text=(m.subject||'')+' '+m.text;
 const likelyFrench=/\b(?:mon|ma|mes|je|nous|fils|fille|enfant|filtre|malade|hopital|sante|moisissure|securite|intoxiqu\w*)\b/.test(fold(text));
 return injurySignal(text)||{language:likelyFrench||t.country==='France'?'French':'English',signal:'Safety concern'};
}
export const disputeSignal=value=>/\b(?:charge[\s-]?backs?|bank (?:claim|dispute|reversal)|(?:card|payment|paypal|shopify) dispute|disput(?:e[ds]?|ing) (?:this |it |the |my |a )?(?:payment|charge|transaction|with (?:the |my )?bank)|retro[\s-]?factur\w*|litige (?:bancaire|de paiement|paypal)|contestation (?:bancaire|du paiement|de (?:la )?transaction)|contest\w* (?:le |ce |mon )?(?:paiement|debit))\b/.test(fold(value));
