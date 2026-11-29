/**
 * Famous dead sites for one-click tombstones on the home page. Static, pure and
 * client-safe. Years are when each service lived (public history), not Archive
 * capture dates; the tomb page shows the Archive's own dates.
 */

export interface FamousGrave {
  name: string;
  /** What a user would type; normalized with normalizeUrl like any search. */
  address: string;
  born: number;
  died: number;
  epitaph: string;
}

export const FAMOUS_GRAVES: readonly FamousGrave[] = [
  { name: "Google Reader", address: "reader.google.com", born: 2005, died: 2013, epitaph: "Mourned by millions of unread counts." },
  { name: "GeoCities", address: "geocities.com", born: 1994, died: 2009, epitaph: "Thirty-eight million homepages, one eviction notice." },
  { name: "Google+", address: "plus.google.com", born: 2011, died: 2019, epitaph: "Everyone had circles. Nobody stayed." },
  { name: "Megaupload", address: "megaupload.com", born: 2005, died: 2012, epitaph: "Taken in a dawn raid." },
  { name: "Path", address: "path.com", born: 2010, died: 2018, epitaph: "A small, private network that stayed small." },
  { name: "AltaVista", address: "altavista.com", born: 1995, died: 2013, epitaph: "It searched the web before Google did." },
];
