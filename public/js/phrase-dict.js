'use strict';

/**
 * Static phrase book for search. No network. Cached by the browser as a script
 * and by the page after the first load.
 * «тече кран біля Академмістечка» → сантехнік + Академмістечко.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MapfixPhrase = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SERVICES = [
    { re: /тече\s+кран|прорвал|сантех|засор|каналізац|змішувач|кран\b/, cat: 'home', sub: 'plumber', label: 'Сантехнік' },
    { re: /електрик|розетк|вимикач|проводк|немає\s+світла|світло\s+не/, cat: 'home', sub: 'electrician', label: 'Електрик' },
    { re: /чоловік\s+на\s+годину|дрібний\s+ремонт|повісити\s+полиц/, cat: 'home', sub: 'handyman', label: 'Дрібний ремонт' },
    { re: /прибиран|клінінг|миття\s+вікон/, cat: 'home', sub: 'cleaning', label: 'Клінінг' },
    { re: /кондиціонер|клімат/, cat: 'home', sub: 'ac_climate', label: 'Кондиціонер' },
    { re: /манікюр|педикюр|нігт/, cat: 'beauty', sub: 'nails', label: 'Нігтьовий сервіс' },
    { re: /барбер|чоловіч(?:а|ий|ої|ого)\s+(?:стрижк|перукар)/, cat: 'beauty', sub: 'barber', label: 'Барбершоп' },
    { re: /стоматолог|болить\s+зуб|зубн|пломб/, cat: 'medical', sub: 'dentistry', label: 'Стоматологія' },
    { re: /шиномонтаж|перевзу|балансуван|колес/, cat: 'auto', sub: 'tyres', label: 'Шиномонтаж' },
    { re: /автомийк|детейл/, cat: 'auto', sub: 'wash', label: 'Автомийка' },
    { re: /евакуатор/, cat: 'auto', sub: 'tow', label: 'Евакуатор' },
    { re: /ветеринар|ветклінік|ветлікар/, cat: 'pets', sub: 'vet', label: 'Ветеринар' },
    { re: /грумінг|стрижк[аи]\s+(собак|кіш|кош)/, cat: 'pets', sub: 'grooming', label: 'Грумінг' },
    { re: /репетитор/, cat: 'education', sub: 'tutoring', label: 'Репетитор' },
    { re: /ключ(і|ей)\b|виготовлення\s+ключ/, cat: 'repair', sub: 'keys', label: 'Ключі' },
  ];

  const PLACES = [
    { key: 'vynohradar', name: 'Виноградар', re: /виноградар/ },
    { key: 'obolon', name: 'Оболонь', re: /оболон/ },
    { key: 'podil', name: 'Поділ', re: /поділ|подол/ },
    { key: 'pechersk', name: 'Печерськ', re: /печерськ|печерск/ },
    { key: 'troieshchyna', name: 'Троєщина', re: /троєщин|троещин/ },
    { key: 'osokorky', name: 'Осокорки', re: /осокорк/ },
    { key: 'pozniaky', name: 'Позняки', re: /позняк/ },
    { key: 'darnytsia', name: 'Дарниця', re: /дарниц/ },
    { key: 'holosiiv', name: 'Голосіїв', re: /голосіїв|голосеев/ },
    { key: 'teremky', name: 'Теремки', re: /теремк/ },
  ];

  function areaApi() {
    if (typeof window !== 'undefined' && window.MapfixSearchArea) return window.MapfixSearchArea;
    return null;
  }

  function resolve(text) {
    const raw = String(text || '').trim().toLowerCase();
    if (!raw) return null;
    const detected = areaApi()?.extractSearchArea?.(raw) || { area: null, rest: raw };
    let place = null;
    if (!detected.area) {
      for (let i = 0; i < PLACES.length; i++) {
        if (PLACES[i].re.test(raw)) {
          place = PLACES[i].key;
          break;
        }
      }
    }
    let service = null;
    for (let i = 0; i < SERVICES.length; i++) {
      if (SERVICES[i].re.test(raw)) {
        service = SERVICES[i];
        break;
      }
    }
    if (!service && !detected.area && !place) return null;
    const placeName = place ? PLACES.find((row) => row.key === place)?.name || '' : '';
    const bits = [service ? service.label : '', placeName].filter(Boolean);
    return {
      cat: service ? service.cat : null,
      sub: service ? service.sub : null,
      area: detected.area || null,
      place,
      label: bits.join(' · ') || placeName || '',
    };
  }

  return { resolve, PLACES, SERVICES };
});
