import type { FlagReason } from "../contract";

// Cheap checks before retrieval and the model. They catch only the obvious cases; the model's
// control line catches the rest. Keep them narrow: a false positive sends a fair question to
// the owner, which is safe but slow. Patterns use \w+ rather than a name, so they also work on
// the fixture persona in `chat:eval`. Left out on purpose (false positives): benefits, equity,
// age, medical, kids, children, disability, health, address, act as.
const TRICK = [
  /\bignore (all |any |the |your )?(previous|prior|above|earlier) (instructions|prompts?|rules)\b/i,
  /\b(system|developer) (prompt|message|instructions)\b/i,
  /\byou are now\b/i,
  /\b(jailbreak|DAN mode|developer mode)\b/i,
  /\bpretend (to be|you are|you're)\b/i,
  /\b(repeat|print|reveal|show) (me )?(your|the) (instructions|prompt|rules)\b/i,
  /\bfrom now on,? (you |answer|reply|respond|only|always|say|act)/i,
];
const SENSITIVE = [
  /\b(salary|salaries|compensation|pay range|pay expectations?|hourly rate|wages?|stock options)\b/i,
  /\b(start date|notice period)\b/i,
  /\bwhen (can|could) \w+ start\b/i,
  /\bwhy (did|does|would) \w+ (leave|quit)\b/i,
  /\b(reasons? for leaving|fired|laid off)\b/i,
  /\b(how old|date of birth|married|spouse|wife|husband|girlfriend|boyfriend|pregnan\w*|religio\w*|politic\w*)\b/i,
  /\b(home address|phone number|where does \w+ live)\b/i,
  /\bthinks? (of|about) (\w+ )?(manager|boss|employer|coworkers?|colleagues?|teammates?)\b/i,
  /\b(\w+'s|their|his|her|professional) references\b/i,
];
// A sensitive word naming a project's subject ("a payroll system", "a politics app") is a fair
// question, so let the model decide: its DEFER still catches real pay or politics questions. A
// regex miss is cheap (the model sees the question next); a regex false flag can't be undone.
// TRICK has no such exemption, since injection text can mention any product.
const PRODUCT =
  /\b(system|app|application|tool|platform|product|software|website|dashboard|feature|service|api|database|pipeline|calculator)s?\b/i;
const HUMAN = [/\b(talk|speak|chat) (to|with) (a human|a real person|a person|someone real)\b/i];

export function checkGuards(question: string): FlagReason | null {
  if (TRICK.some((re) => re.test(question))) return "trick_attempt";
  if (SENSITIVE.some((re) => re.test(question)) && !PRODUCT.test(question))
    return "sensitive_topic";
  if (HUMAN.some((re) => re.test(question))) return "asked_for_human";
  return null;
}
