/* ============ KRÁTKÝ NÁVOD PRO PARTU A SUBDODAVATELE ============
   Jen to, co člověk dělá KAŽDÝ DEN. Vejde se na jednu obrazovku telefonu.
   Vyčerpávající manuál to není a být nemá — kdo si ho přečte celý, ten už
   appku umí.

   Texty jsou psané pro lidi, kteří s aplikací nikdy nedělali, a část party
   jsou Ukrajinci, kteří česky mluví, ale hůř čtou. Proto krátké věty,
   žádné cizí slovo a názvy tlačítek DOSLOVA tak, jak jsou na obrazovce
   (viewWorker / viewSub v app.js) — ať člověk hledá to samé, co vidí.

   Použití:  navodHtml('worker')  |  navodHtml('sub')   → vrací HTML (string)

   Třídy jsou stejné jako ve zbytku aplikace (card, urow, note, badge, muted),
   takže návod vypadá jako další karta, ne jako cizí těleso. */

/* Jeden krok návodu = řádek s emoji vlevo a textem vpravo. */
function navodKrok(emoji, nadpis, text) {
  return `<div class="urow" style="align-items:flex-start">
      <span style="font-size:19px;flex:none">${emoji}</span>
      <div><b>${nadpis}</b><br><span class="muted">${text}</span></div>
    </div>`;
}

/* Společný konec — je stejný pro obě role. */
function navodPata() {
  return navodKrok('💬', 'Něco nefunguje?',
      'Nahoře v liště ťukni na <b>💬</b>. Napiš, co se stalo, a ťukni <b>📤 Odeslat</b>. '
    + 'Uvidí to vedení a ozve se ti.')
  + `<div class="note">Když nemáš signál, nic se neztratí. Appka si to podrží v telefonu
      a odešle sama, až budeš mít internet.</div>`;
}

/* ---- PARTA (píchá docházku) ---- */
function navodWorker() {
  return `<div class="card">
    <h3 onclick="navodPrepni()" style="cursor:pointer;display:flex;align-items:center;gap:8px">
      📖 Návod — jak na to každý den (FAQ)
      <span class="muted" style="margin-left:auto;font-weight:400;font-size:13px">${navodOtevreny() ? 'skrýt ▲' : 'ukázat ▼'}</span></h3>
    <div style="${navodOtevreny() ? '' : 'display:none'}">

    ${navodKrok('🕐', 'Kde co najdeš',
        'Dole je pět záložek. <b>🕐 Dnes</b> — píchačka a zápis, tady jsi skoro pořád. '
      + '<b>📌 Úkoly</b> — co máš udělat. <b>🏗 Stavba</b> — harmonogram etap (seznam nebo osa), výkresy, poznámky a klíče. '
      + '<b>📓 Deník</b> — co se na stavbě psalo, i s fotkami. '
      + '<b>⏱ Hodiny</b> — kolik máš odpracováno.')}

    ${navodKrok('📍', 'Přijdeš na stavbu',
        'Záložka <b>🕐 Dnes</b>. Nahoře vyber stavbu a ťukni <b>📍 ZAPSAT PŘÍCHOD</b>. '
      + 'Otevře se přední kamera — dej <b>obličej do oválu</b> a ťukni <b>📸 Vyfotit</b>. Fotka jde pořídit jen teď z kamery, z galerie ne. '
      + '<b>Bez fotky a bez polohy se příchod nezapíše.</b> Telefon kontroluje, že jsi opravdu na té stavbě — '
      + 'musíš mít zapnutou polohu a povolenou kameru i polohu pro Deník. Když to nejde, ozvi se vedení.')}

    ${navodKrok('🥪', 'Jdeš na oběd',
        'Ťukni na řádek <b>🥪 Začít pauzu</b> a potvrď. Až se vrátíš do práce, '
      + 'ťukni na ten samý řádek znovu. Čas pauzy se ti odečte z hodin.')}

    ${navodKrok('✍️', 'Napiš, co jsi dělal',
        'Ve stejné záložce <b>🕐 Dnes</b>, kousek níž, je <b>✍️ Nový zápis do deníku</b>. '
      + 'Piš krátce, každá věta je jedna odrážka. '
      + 'Pak ťukni <b>📸 Vyfotit</b> (otevře foťák) nebo <b>🖼 Z galerie</b> (víc fotek najednou) a přidej fotky — nejvíc 20, '
      + 'nebo ťukni na nabízené <b>fotky ke stavbě bez zápisu</b> (jsou už na Disku, nic se nenahrává znovu). Fotky jde k zápisu přidat i dodatečně: otevři zápis a dole u médií je Vyfotit / Z galerie / fotky ke stavbě. '
      + 'aspoň jedna musí být. '
      + 'Nakonec <b>📤 ODESLAT ZÁPIS</b>.')}

    ${navodKrok('📷', 'Fotka je povinná',
        'Bez fotky zápis odeslat nejde. Podle fotek vedení pozná, co je hotové, '
      + 'a ukazuje je zákazníkovi. Vyfoť, co jste dnes udělali.')}

    ${navodKrok('📎', 'Soubor k úkolu',
        'U úkolu (i při zadávání) je <b>⬆ Soubor z počítače</b> a <b>📐 Z podkladů stavby</b>. '
      + 'Soubor z telefonu nebo počítače se uloží na Disk stavby do složky <b>Úkoly</b> a u úkolu zůstane odkaz. '
      + 'Ťuknutím na název se otevře.')}

    ${navodKrok('💬', 'Odpovědi u úkolu',
        'Ťukni na úkol a dole napiš odpověď. U každé odpovědi můžeš <b>↩ reagovat</b> (vznikne '
      + 'podvlákno), svou odpověď <b>✏️ upravit</b> nebo <b>🗑 smazat</b> — původní znění zůstane '
      + 'v historii („upraveno"). Cizí odpověď upravit nejde. Vedení může jakoukoli odpověď smazat úplně, i s reakcemi pod ní a bez stopy. '
      + '<b>➕ úkol z toho</b> založí z odpovědi nový úkol.')}

    ${navodKrok('⬆', 'Fotky se posílají na Disk samy',
        'Nahoře vidíš <b>🕓 čeká na odeslání</b> nebo <b>⬆ odesílám</b>. Na Androidu to telefon '
      + 'dokončí sám i se zavřenou appkou — průběh je v oznámeních. Na iPhonu nech appku chvíli '
      + 'otevřenou, displej nezhasne, dokud to nedoběhne. Nic se neztratí.')}

    ${navodKrok('🏁', 'Odcházíš domů',
        'Ťukni <b>🏁 ZAPSAT ODCHOD</b>. Znovu se otevře přední kamera, vyfoť se — obličej do oválu. I odchod chce polohu. Tím máš den hotový.')}

    ${navodKrok('🕗', 'Zapomněl jsi odchod',
        'Druhý den nahoře uvidíš <b>Neuzavřený den</b>. Ťukni '
      + '<b>🕗 POŽÁDAT O DOPLNĚNÍ ODCHODU</b>, napiš, v kolik jsi odešel a proč jsi nepíchnul. '
      + 'Vedení to schválí a den se uzavře. <b>Do té doby se ti ty hodiny nepočítají.</b> '
      + 'Nový příchod si dneska zapíšeš normálně, čekání ti ho neblokuje.')}

    ${navodKrok('📌', 'Úkoly',
        'Záložka <b>📌 Úkoly</b> dole. Hotový úkol odškrtni čtverečkem vlevo — dostane „čeká na potvrzení vedení" '
      + 'a zmizí, až ho vedení potvrdí. Omyl vrátíš dalším ťuknutím. '
      + 'Číslo na záložce říká, kolik jich ještě čeká. Úkol může patřit víc lidem najednou '
      + '(při zadávání <b>➕ další odpovědné osoby</b>) a k termínu jde přidat i čas. '
      + 'Otevřený úkol se ťuknutím vedle okna nezavře, aby ses nepřišel o rozepsaný text — zavírá se tlačítkem <b>Zavřít</b>.')}

    ${navodKrok('🏗', 'Všechno o stavbě',
        'Záložka <b>🏗 Stavba</b> dole. Nahoře si <b>vybereš stavbu</b> — můžeš se podívat '
      + 'i na jinou, než na které máš píchnuto, docházce to nevadí. '
      + '<b>🚚 Závoz — co chybí</b> — když ti něco dojde nebo chybí, napiš to sem jedním řádkem '
      + '(klidně s fotkou obalu). Doveze se při příštím závozu; kdo to převezme, ťukne <b>✓ Dovezeno</b>. '
      + 'Přes <b>📎</b> jde k položce přiložit soubor, třeba objednávku v PDF — ukládá se na Disk stavby do složky Závozy a otevřeš ho ťuknutím na název. '
      + 'Když to potřebuješ do určitého dne, vyplň <b>📅 potřebuju do</b> — po termínu položka zčervená a vedení ji vidí nahoře. '
      + '<b>📐 Podklady stavby</b> — ťukni <b>📂 Zobrazit podklady</b>, jsou tam výkresy a přílohy. '
      + '<b>📝 Poznámky ke stavbě</b> — kódy, kontakty, kde se zavírá voda. '
      + '<b>🔑 Klíče u mě</b> — když klíč někomu dáš, hned ťukni <b>Předat</b>.')}

    ${navodKrok('📓', 'Co se na stavbě dělalo',
        'Záložka <b>📓 Deník</b> dole. Nahoře vybereš stavbu, pod tím jsou zápisy i s fotkami — '
      + 'svoje i od ostatních. Ťuknutím na fotku se otevře velká.')}

    ${navodKrok('⏱', 'Kolik mám odpracováno',
        'Záložka <b>⏱ Hodiny</b> dole. Nahoře je součet za měsíc, pod tím den po dni. '
      + 'Šipkami <b>‹ ›</b> přepneš měsíc. <b>Neúplný den</b> znamená, že chybí příchod '
      + 'nebo odchod — takový den se ti do hodin nepočítá, dokud ho vedení nedoplní. '
      + 'Peníze tu nejsou, sazbu vidí jen vedení.')}

    ${CFG.vapidKey ? navodKrok('🔔', 'Ať ti telefon dá vědět',
        'Dole na téhle stránce je <b>🔔 Zapnout upozornění</b>. Ťukni a povol je. '
      + 'Pak ti telefon cinkne, když ti někdo zadá <b>nový úkol</b>, odpoví u tvého úkolu nebo ho odškrtne, a večer připomene, '
      + 'kdyby ses zapomněl odepsat ze stavby. Nic jiného ti chodit nebude. '
      + '<b>Na iPhonu to jde jen tehdy, když máš Deník přidaný na ploše</b> — '
      + 'v Safari jako záložka to Apple nedovolí.') : ''}

    ${navodPata()}
    </div>
  </div>`;
}

/* ---- SUBDODAVATEL (hodiny nepíchá, hlásí návštěvu stavby) ---- */
function navodSub() {
  return `<div class="card">
    <h3 onclick="navodPrepni()" style="cursor:pointer;display:flex;align-items:center;gap:8px">
      📖 Návod — jak na to každý den (FAQ)
      <span class="muted" style="margin-left:auto;font-weight:400;font-size:13px">${navodOtevreny() ? 'skrýt ▲' : 'ukázat ▼'}</span></h3>
    <div style="${navodOtevreny() ? '' : 'display:none'}">

    ${navodKrok('🕐', 'Kde co najdeš',
        'Dole jsou čtyři záložky. <b>🕐 Dnes</b> — příchod a odchod, tady jsi skoro pořád. '
      + '<b>📌 Úkoly</b> — co máte udělat. <b>🏗 Stavba</b> — harmonogram etap (seznam nebo osa), výkresy, poznámky a klíče. '
      + '<b>📓 Deník</b> — co se na stavbě psalo, i s fotkami.')}

    ${navodKrok('🧰', 'Přijedete na stavbu',
        'Záložka <b>🕐 Dnes</b>. Vyber stavbu. Do malého políčka vedle napiš, <b>kolik vás tu je</b> — i s tebou. '
      + 'Do řádku pod tím napiš, <b>co tu dnes budete dělat</b>. '
      + 'Ťukni <b>✅ ZAPSAT PŘÍCHOD</b>.')}

    ${navodKrok('🏁', 'Odjíždíte',
        'Ťukni <b>🏁 ZAPSAT ODCHOD</b>. Appka se zeptá <b>Co jste dnes udělali?</b> — '
      + 'napiš aspoň jednu větu, klidně krátkou.')}

    ${navodKrok('📷', 'Přidej fotky',
        'Ve stejném okně ťukni <b>📸 Vyfotit</b> (otevře foťák) nebo <b>🖼 Z galerie</b> (víc fotek najednou) a přidej fotky toho, '
      + 'co jste udělali — nejvíc 20. <b>Bez fotky odchod zapsat nejde.</b> '
      + 'Fotky, které už někdo nahrál ke stavbě bez zápisu (u stavby v záložce <b>📷 Fotky</b>), se ti pod fotkami nabídnou — ťukni na ně a přidají se do zápisu bez dalšího nahrávání. '
      + 'Podle fotek vedení pozná, že je práce hotová, a ukazuje je zákazníkovi. '
      + 'Nakonec ťukni <b>🏁 ODESLAT A ZAPSAT ODCHOD</b>.')}

    ${navodKrok('📓', 'Kam to jde',
        'Tvůj text i fotky jdou vedení jako zápis do deníku stavby. '
      + 'Vedení to schválí a je to hotové.')}

    ${navodKrok('📌', 'Úkoly',
        'Záložka <b>📌 Úkoly</b> dole. Hotový úkol odškrtni čtverečkem vlevo.')}

    ${navodKrok('🏗', 'Všechno o stavbě',
        'Záložka <b>🏗 Stavba</b> dole. Nahoře si <b>vybereš stavbu</b> — klidně i jinou, '
      + 'než na kterou jsi zapsal příchod. '
      + '<b>📐 Podklady stavby</b> — výkresy a přílohy, ťukni <b>📂 Zobrazit podklady</b>. '
      + '<b>📝 Poznámky ke stavbě</b> — kódy, kontakty, kde se zavírá voda. '
      + '<b>🔑 Klíče u mě</b> — když klíč někomu dáš, hned ťukni <b>Předat</b>.')}

    ${navodKrok('📓', 'Co se na stavbě dělalo',
        'Záložka <b>📓 Deník</b> dole — nahoře vybereš stavbu, pod tím zápisy i s fotkami.')}

    ${CFG.vapidKey ? navodKrok('🔔', 'Ať ti telefon dá vědět',
        'Dole na téhle stránce je <b>🔔 Zapnout upozornění</b>. Ťukni a povol je. '
      + 'Pak ti telefon cinkne, když ti někdo zadá <b>nový úkol</b>, odpoví u tvého úkolu nebo ho odškrtne, a večer připomene, '
      + 'kdyby ses zapomněl odepsat ze stavby. Nic jiného ti chodit nebude. '
      + '<b>Na iPhonu to jde jen tehdy, když máš Deník přidaný na ploše</b> — '
      + 'v Safari jako záložka to Apple nedovolí.') : ''}

    ${navodPata()}
    </div>
  </div>`;
}

/* Rozcestník. Cokoli jiného než 'sub' bere jako partu — kdyby se role
   někdy přejmenovala, dostane člověk radši návod party než prázdno. */
/* Návod si každý zavře, až ho nepotřebuje — a telefon si to zapamatuje.
   Poprvé je otevřený, ať ho člověk vůbec uvidí. */
/* Stav se drží i v paměti. Na starším iPhonu v soukromém režimu localStorage
   zápis odmítne — bez téhle pojistky by šipka pořád hlásila „skrýt" a ťuknutí
   by nedělalo nic. */
let _navodOtevren = null;
function navodOtevreny() {
  if (_navodOtevren !== null) return _navodOtevren;
  try { return localStorage.getItem('denik_navod') !== 'zavreno'; } catch (e) { return true; }
}
function navodPrepni() {
  _navodOtevren = !navodOtevreny();
  try { localStorage.setItem('denik_navod', _navodOtevren ? 'otevreno' : 'zavreno'); } catch (e) {}
  if (typeof render === 'function') render();
}
function navodHtml(role) {
  return role === 'sub' ? navodSub() : navodWorker();
}
