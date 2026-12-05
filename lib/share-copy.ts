/** Short, human share prompts. One variant per translator, picked from its slug so it stays stable. */
export interface GateCopy {
  title: string;
  body: string;
  button: string;
}

function hash(value: string) {
  let h = 0;
  for (let i = 0; i < value.length; i += 1) h = (h * 31 + value.charCodeAt(i)) >>> 0;
  return h;
}

export function buildGateCopy(translatorName: string, slug: string): GateCopy {
  const name = translatorName.trim() || "this translator";
  const options: GateCopy[] = [
    {
      title: "Your twist is ready, and it's a good one 👀",
      body: `We're a tiny indie team running ${name} on coffee and Pinterest shares. Pin it and we'll reveal your result. It helps more than you know. 💛`,
      button: "Pin it & reveal my twist",
    },
    {
      title: "Plot twist: you have to see this 🔥",
      body: `Our server hamster 🐹 worked very hard on this ${name} result. One Pin = one snack for the hamster, and a laugh for your followers.`,
      button: "Feed the hamster & reveal",
    },
    {
      title: "Too good to keep to yourself ✨",
      body: `Your words just went through ${name}. Share it so someone else can be as confused (and amused) as you're about to be.`,
      button: "Share it & unblur my twist",
    },
    {
      title: "Small site, big dreams 🥹",
      body: `${name} is free because people like you share it. One Pin keeps us going, and you get your result in about ten seconds.`,
      button: "Help us out & reveal",
    },
    {
      title: "Your result is hiding behind a Pin 🫣",
      body: `Pin this ${name} result and we'll unblur it. Bonus: you become the funniest person on someone's feed today.`,
      button: "Pin it to unblur",
    },
  ];
  return options[hash(slug) % options.length];
}
