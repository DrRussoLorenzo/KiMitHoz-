# Admin fiók és vezérlőpult

1. A helyi `.env` fájlban állítsd be az `ADMIN_EMAIL` és `ADMIN_PASSWORD` változókat (a jelszó legalább 8 karakter legyen). A `.env.example` mintát ad; ne tölts fel valódi jelszót a verziókezelőbe.
2. Indítsd újra a szervert. Az első indításkor az alkalmazás létrehozza az admin fiókot; ezután az admin a szokásos bejelentkezési oldalon, e-mail-címmel és jelszóval léphet be.
3. A belépés után a bal oldali menü Admin panel pontja nyitja meg a kezelőfelületet, vagy közvetlenül megnyitható a `/admin.html` cím.

Az adatbázis egyedi indexe legfeljebb egy admin szerepkörű felhasználót enged. Az admin API minden végpontja a szerveren ellenőrzi a bejelentkezést és az admin szerepkört; az admin fiók a panelen nem törölhető, és a felhasználókezelőből nem adható további admin szerepkör. A fiók létrehozása után az admin jelszavát ne tartsd meg az alkalmazás konfigurációjában, kivéve ha egy még nem létező admin fiókot kell létrehozni.

A panel a felhasználói fiókokat, bulikat, értesítéseket és buli-chatüzeneteket kezeli (listázás/keresés, létrehozás, szerkesztés, törlés). A törlés visszafordíthatatlan; a felhasználó vagy buli törlése a hozzá kapcsolódó adatokat is eltávolítja.
A panel az összes felhasználói fiókot, bulit, bulihoz tartozó tételt, értesítést és chatüzenetet kezeli (keresés, lapozható listázás, létrehozás, szerkesztés, törlés). A felhasználó profilja, beállításai, kapcsolatai és jelszava szerkeszthető; normál felhasználó kitiltható vagy feloldható. A kitiltás azonnal érvényes a bejelentkezésre és minden érvényes munkamenetre is. Az admin fiók nem tiltható ki és nem törölhető.

A törlés visszafordíthatatlan; a felhasználó vagy buli törlése a hozzá kapcsolódó adatokat is eltávolítja. A panel 50-es oldalakon jeleníti meg az adatokat, ezért az oldalak végiglapozásával a teljes adatbázis áttekinthető.

## Ingyenes termékkereső és árfigyelő

Az árfigyelő a buli részletein belüli „Ki mit hoz?” panelbe van integrálva. Először a MongoDB-ben tárolt, ellenőrzött katalógust keresi. Csak hiányzó vagy 24 óránál régebbi találatnál próbál hivatalos, nyilvános JSON feedet frissíteni; a sikertelen frissítés nem cseréli le az utolsó sikeres árakat. Az adatforrásban a GVH az elsődleges, az áruházi feedek csak kiegészítők.

**Nincs beégetett, nem dokumentált GVH vagy áruházi végpont.** A GVH nyilvános oldala tájékoztatást ad a napi árakról, de ebből önmagában nem következik, hogy egy harmadik fél automatizált, tömeges adatkinyerésre jogosult. A szerver ezért csak akkor kér le adatot, ha az üzemeltető a GVH-tól/áruháztól kifejezetten jóváhagyott, géppel olvasható feed URL-t állít be. Nem használ böngészőautomatizálást, rejtett webes API-t, fizetős szolgáltatást vagy hozzáférés-korlátozás megkerülését.

### Jóváhagyott feed beállítása

- `GVH_PRICE_FEED_URL`: opcionális, jóváhagyott HTTPS JSON feed a `gvh.hu` vagy `arfigyelo.gvh.hu` domainről.
- `RETAIL_PRICE_FEEDS`: opcionális JSON objektum áruházanként. A támogatott kulcsok: `tesco`, `lidl`, `penny`, `aldi`, `auchan`, `spar`; a URL-ek csak a megfelelő áruház hivatalos HTTPS-domainjén lehetnek.
- Feedformátum: JSON tömb vagy `{ "products": [...] }`. A rekordok mezői: `store` (csak GVH feedben), `externalId`, `name`, `regularPrice`, opcionálisan `barcode`, `brand`, `packageSize`, `imageUrl`, `promoPrice`, `promoEndsAt`. Minden ár HUF egész szám legyen, a kép URL-je HTTPS. Teljes katalógus cseréjéhez csak `{ "completeSnapshot": true, "products": [...] }` fogadható el.
- `PRICE_REFRESH_SECRET`: véletlenszerű, szerveroldali titok. Ugyanezt GitHub repo secretként is add meg.

Az adapter elutasítja a nem HTTPS, átirányított, nem hivatalos domainről érkező, hibás vagy nem teljes rekordokat. A nyers forrás URL-je és a frissítési idő termékenként tárolódik. Korábbi, ellenőrizetlen árrekordok inaktívként maradnak az adatbázisban, nem jelennek meg a keresésben.

### Napi frissítés GitHub Actions-szel

1. A GitHub repó **Settings → Secrets and variables → Actions** lapján hozz létre egy `APP_BASE_URL` repository variable-t (például `https://kimithoz.onrender.com`) és egy `PRICE_REFRESH_SECRET` secretet.
2. A szerver `.env`/üzemeltetési változói között legyen ugyanaz a `PRICE_REFRESH_SECRET`, valamint a jóváhagyott feed URL(ek).
3. A `.github/workflows/price-refresh.yml` workflow UTC szerint a 03:00 és 04:00 órás időpontot is meghívja, a szerver pedig csak a `Europe/Budapest` szerinti 05:00-s futást fogadja el (CET/CEST miatt). A napi dátumra MongoDB-s zárolás akadályozza meg a duplázást.

Felhasználói API-k: `GET /api/prices/status`, `GET /api/prices/search?q=tej` vagy `GET /api/prices/search?barcode=...`, `GET /api/prices/products/:productId/history`, `GET/POST /api/prices/watches` és `DELETE /api/prices/watches/:watchId`. A napi workflow végpontja `POST /api/prices/daily-refresh`, amelyet csak a `PRICE_REFRESH_SECRET` Bearer tokennel lehet hívni.

A GVH felhívja a figyelmet arra is, hogy az Árfigyelő adatai nem igazolják a termék adott üzletben való elérhetőségét. A felület ezért megjeleníti az adatforrást és frissítési időt; vásárlás előtt ellenőrizd a bolti árat és készletet.

A vezérlőpult külön kártyán jelzi a függő regisztrációk számát; a kártyára kattintva megnyílik az ellenőrzési lista. A „Műveleti napló” fül az adminisztrátori létrehozásokat, módosításokat, törléseket és regisztrációs döntéseket mutatja, kereshető és lapozható formában. A napló nem tárolja a kérés tartalmát, jelszavakat vagy feltöltött dokumentumokat.

## Regisztrációs ellenőrzés

A felhasználó a regisztrációs űrlapon megadja az adatait és feltölti a személyi igazolvány, illetve az arcképét. A kérelmeket az admin panel „Regisztrációk ellenőrzése” menüpontjában lehet megtekinteni, elfogadni vagy elutasítani. SMTP-beállítás nem szükséges. A döntés után a felhasználó bejelentkezéskor kap visszajelzést; elfogadás esetén a főoldalon is megjelenik az értesítés. A képek a nem publikus `private/verification/` mappában vannak, csak admin API-n keresztül érhetők el, és az elbírálás után törlődnek.
