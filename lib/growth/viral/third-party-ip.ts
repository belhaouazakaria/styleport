/**
 * Source concepts that name a third-party franchise or character. The image
 * provider refuses these prompts (HTTP 400), which burned the concept and an
 * image attempt without producing a Pin, so they are skipped before any spend.
 */
const THIRD_PARTY_IP = new RegExp(
  "\\b(?:" +
    [
      "sponge ?bob", "patrick star", "squidward", "toy story", "woody", "buzz (?:lightyear|look)",
      "pingas", "robotnik", "sonic", "mario", "luigi", "pok[eé]mon", "pikachu", "svtfoe",
      "star vs", "disney", "pixar", "marvel", "avengers", "batman", "spider ?man", "naruto",
      "goku", "dragon ball", "minecraft", "fortnite", "roblox", "barbie", "hello kitty",
      "mickey", "simpsons", "family guy", "peppa", "bluey", "shrek", "frozen", "harry potter",
      "hogwarts", "star wars", "yoda", "pepe", "shin chan", "doraemon", "gumball", "steven universe",
    ].join("|") +
    ")\\b",
  "i",
);

export function namesThirdPartyIp(title: string): boolean {
  return THIRD_PARTY_IP.test(title);
}
