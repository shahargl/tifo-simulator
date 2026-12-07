"""Download reference photos (and their licence metadata) from Wikimedia Commons.

Usage: python3 scripts/fetch-commons-photos.py stadiums/<id>/reference <thumb-width> stadiums/<id>/reference/commons-titles.txt

Merges into an existing _meta.json, so hand-written notes (e.g. "pre-renovation") survive a re-run.
"""
import time, json, sys, urllib.request, urllib.error, urllib.parse, os, re
out = sys.argv[1]; width = int(sys.argv[2]); titles = [l.strip() for l in open(sys.argv[3], encoding="utf-8") if l.strip()]
UA = {"User-Agent": "tifo-sim-research/0.1 (personal research)"}
_mp = os.path.join(out, "_meta.json")
meta = json.load(open(_mp, encoding="utf-8")) if os.path.exists(_mp) else {}
for i in range(0, len(titles), 40):
    chunk = titles[i:i+40]
    q = urllib.parse.urlencode({"action":"query","titles":"|".join(chunk),"prop":"imageinfo","iiprop":"url|size|extmetadata","iiurlwidth":width,"format":"json"})
    d = json.load(urllib.request.urlopen(urllib.request.Request("https://commons.wikimedia.org/w/api.php?"+q, headers=UA)))
    for p in d["query"]["pages"].values():
        if "imageinfo" not in p: print("MISSING", p.get("title")); continue
        ii = p["imageinfo"][0]; em = ii.get("extmetadata", {})
        name = re.sub(r'[^\w\-.]+', '_', p["title"][5:])
        url = ii.get("thumburl") or ii["url"]
        fn = os.path.join(out, name if name.lower().endswith(('.jpg','.jpeg','.png')) else name+'.jpg')
        for attempt in range(8):
            if os.path.exists(fn): break
            try:
                open(fn,"wb").write(urllib.request.urlopen(urllib.request.Request(url, headers=UA)).read()); time.sleep(2); break
            except urllib.error.HTTPError as e:
                if e.code != 429: print("FAIL", name, e.code); break
                time.sleep(15*(attempt+1))
        meta[name] = {**meta.get(name, {}), "title": p["title"], "page": ii.get("descriptionurl"), "original": ii["url"], "w": ii["width"], "h": ii["height"],
                      "date": re.sub('<[^>]+>','',em.get("DateTimeOriginal",{}).get("value","")), "author": re.sub('<[^>]+>','',em.get("Artist",{}).get("value","")),
                      "license": em.get("LicenseShortName",{}).get("value",""), "desc": re.sub('<[^>]+>','',em.get("ImageDescription",{}).get("value",""))[:300]}
        print(name, ii["width"], ii["height"], meta[name]["date"][:10], meta[name]["license"])
json.dump(meta, open(os.path.join(out, "_meta.json"), "w"), ensure_ascii=False, indent=1)
