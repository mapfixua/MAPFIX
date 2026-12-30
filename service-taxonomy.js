'use strict';

/**
 * Статична таксономія MapFix: 14 груп поверх наявних ключів.
 * Не входить у /api/data і не пишеться в Supabase. Наявні ключі категорій
 * і підкатегорій не перейменовуються.
 */

const DISCLAIMERS = {
  medical:
    'MapFix не надає медичних консультацій. Перевіряйте кваліфікацію та ліцензію фахівця самостійно.',
  legal:
    'MapFix не надає юридичних консультацій. Перевіряйте свідоцтво фахівця самостійно.',
};

const PIN_COLORS = {
  home: '#0f766e',
  auto: '#1d4ed8',
  health: '#be123c',
  beauty: '#db2777',
  business: '#6d28d9',
  life: '#475569',
};

const PIN_BY_CATEGORY = {
  home: 'home',
  repair: 'home',
  furniture: 'home',
  moving: 'home',
  auto: 'auto',
  medical: 'health',
  beauty: 'beauty',
  legal: 'business',
  it: 'business',
  education: 'life',
  sport: 'life',
  pets: 'life',
  food: 'life',
  rental: 'life',
  events: 'life',
};

const ICONS = {
  legal: 'fa-scale-balanced',
  it: 'fa-laptop',
  events: 'fa-camera',
  moving: 'fa-truck',
};

/** Перший ряд карти: 7 чіпів. Восьмий елемент це кнопка «Більше». */
const FIRST_CHIPS = [
  { label: 'Сантехнік', cat: 'home', sub: 'plumber' },
  { label: 'Електрик', cat: 'home', sub: 'electrician' },
  { label: 'СТО', cat: 'auto', sub: 'auto_repair' },
  { label: 'Шиномонтаж', cat: 'auto', sub: 'tyres' },
  { label: 'Краса', cat: 'beauty' },
  { label: 'Ремонт техніки', cat: 'repair', sub: 'appliances' },
  { label: 'Майстер', cat: 'home', sub: 'handyman' },
];

const GROUPS = [
  { id: 'home_repair', name: 'Дім і ремонт', categories: ['home', 'furniture'] },
  { id: 'repair', name: 'Ремонт техніки', categories: ['repair'] },
  { id: 'auto', name: 'Авто', categories: ['auto'] },
  { id: 'beauty', name: 'Краса і догляд', categories: ['beauty'] },
  { id: 'health', name: 'Здоровʼя і медицина', categories: ['medical'] },
  { id: 'legal', name: 'Юридичні та фінансові послуги', categories: ['legal'] },
  { id: 'education', name: 'Навчання і репетитори', categories: ['education'] },
  { id: 'pets', name: 'Тварини', categories: ['pets'] },
  { id: 'it', name: 'IT та цифрові послуги', categories: ['it'] },
  { id: 'events', name: 'Свята, фото і музика', categories: ['events'] },
  { id: 'sport', name: 'Спорт і відпочинок', categories: ['sport'] },
  { id: 'food', name: 'Їжа на замовлення', categories: ['food'] },
  { id: 'moving', name: 'Перевезення і допомога', categories: ['moving'] },
  { id: 'rental', name: 'Оренда', categories: ['rental'] },
];

const EXISTING = {
  beauty: {
    name: 'Краса',
    subs: {
      nails: 'Нігтьовий сервіс',
      barber: 'Чоловіча стрижка / Барбершоп',
      hair: 'Перукарня / Жіноча стрижка',
      brows: 'Брови та Вії',
      massage: 'Масаж',
      cosmetology: 'Косметологія',
      makeup: 'Макіяж',
      depilation: 'Депіляція та Епіляція',
      permanent_makeup: 'Перманентний макіяж',
    },
  },
  auto: {
    name: 'Авто',
    subs: {
      tyres: 'Шиномонтаж та Балансування',
      wash: 'Автомийка та Детейлінг',
      maintenance: 'Планове ТО та Заміна мастил',
      auto_repair: 'Загальний ремонт та Діагностика',
      auto_electric: 'Автоелектрика та Діагностика електроніки',
      auto_ac: 'Автокондиціонери',
      auto_glass: 'Автоскло',
      body_paint: 'Кузовний ремонт та Малярка',
      tow: 'Евакуатор та Допомога на дорозі',
    },
  },
  repair: {
    name: 'Ремонт та побутові послуги',
    subs: {
      shoes: 'Ремонт взуття та шкіргалантереї',
      atelier: 'Ательє (Ремонт одягу)',
      keys: 'Виготовлення ключів',
      phones: 'Ремонт телефонів та Планшетів',
      computers: 'Ремонт компʼютерів та Ноутбуків',
      appliances: 'Ремонт побутової техніки',
      watches_jewelry: 'Ремонт годинників та Ювелірні послуги',
    },
  },
  pets: {
    name: 'Тварини',
    subs: {
      grooming: 'Грумінг та догляд',
      vet: 'Ветеринарні послуги',
      pet_hotel: 'Готель та Перетримка',
      training: 'Дресирування та Аджиліті',
    },
  },
  home: {
    name: 'Дім та майстри',
    subs: {
      electrician: 'Послуги електрика',
      plumber: 'Послуги сантехніка',
      handyman: 'Дрібний побутовий ремонт (Чоловік на годину)',
      cleaning: 'Клінінг та Прибирання',
      ac_climate: 'Кондиціонери та Клімат',
      gas_appliances: 'Газове обладнання (котли, колонки)',
      renovation: 'Ремонтні та Оздоблювальні роботи',
      locksmith: 'Замки та Двері',
    },
  },
  education: {
    name: 'Навчання та розвиток',
    subs: {
      languages: 'Мовні курси',
      kids_clubs: 'Дитячі клуби',
      creative: 'Творчі студії',
      tutoring: 'Репетитори (шкільні предмети)',
      it_courses: 'IT та Цифрові навички',
      driving: 'Автошкола',
      dance: 'Танці',
    },
  },
  sport: {
    name: 'Спорт та активний відпочинок',
    subs: {
      rent: 'Оренда майданчиків та полів',
      fitness: 'Фітнес та Йога',
      sections: 'Спортивні секції',
      martial: 'Єдиноборства',
      swimming: 'Басейн та Плавання',
      outdoor: 'Активний відпочинок на відкритому повітрі',
    },
  },
  rental: {
    name: 'Оренда',
    subs: {
      housing: 'Оренда житла',
      tools: 'Оренда інструментів',
      equipment: 'Оренда обладнання',
      vehicles: 'Оренда авто та транспорту',
      spaces: 'Оренда приміщень',
      events: 'Оренда для свят та івентів',
      photo_video: 'Фото та відеотехніка',
      construction: 'Будівельна техніка',
    },
  },
  medical: {
    name: 'Медичні та оздоровчі послуги',
    subs: {
      dentistry: 'Стоматологія',
      therapy: 'Терапія та Сімейний лікар',
      diagnostics: 'Діагностика та Аналізи',
      physiotherapy: 'Фізіотерапія та Реабілітація',
      psychology: 'Психологія та Психотерапія',
      medical_massage: 'Лікувальний масаж та Оздоровлення',
      aesthetic_medicine: 'Естетична медицина',
      ophthalmology: 'Офтальмологія та Оптика',
      ent: 'ЛОР',
      pediatrics: 'Педіатрія',
      dermatology: 'Дерматологія',
      wellness: 'Велнес, SPA та Відновлення',
    },
  },
  food: {
    name: 'Їжа',
    subs: {
      cakes: 'Замовлення тортів',
      bakery: 'Замовлення випічки',
      semifinished: 'Замовлення домашніх напівфабрикатів',
      lunch_delivery: 'Доставка комплексних обідів',
      marshmallow: 'Виготовлення зефірних композицій',
      gift_boxes: 'Виготовлення подарункових наборів їстівних',
      catering: 'Кейтеринг і фуршети',
      chocolate: 'Шоколад і цукерки ручної роботи',
      preserves: 'Домашні заготовки та варення',
      healthy: 'ЗОЖ / ПП кухня на замовлення',
    },
  },
  furniture: {
    name: 'Меблі',
    subs: {
      custom_furniture: 'Виготовлення меблів під замовлення',
      assembly: 'Збирання меблів',
      kitchen: 'Кухні під замовлення',
      wardrobes: 'Шафи та гардеробні',
      upholstery: 'Перетяжка та ремонт мʼяких меблів',
      restoration: 'Реставрація та ремонт корпусних меблів',
      installation: 'Монтаж і встановлення меблів',
      office: 'Офісні та комерційні меблі',
      mattress_soft: 'Матраци та мʼякі меблі',
      delivery: 'Доставка та підйом меблів',
    },
  },
};

function sub(name, tags, items) {
  const names = items && items.length ? items : [name];
  return {
    name,
    tags,
    items: names.map((itemName) => ({ name: itemName })),
  };
}

function tagsOnly(tags) {
  return { tags };
}

const OVERLAY = {
  home: {
    subcats: {
      plumber: tagsOnly(['сантехнік', 'сантехник', 'водопровідник', 'водопровід', 'засмічення', 'прочистка труб']),
      electrician: tagsOnly(['електрик', 'электрик', 'електрика', 'проводка', 'розетка', 'щиток']),
      handyman: tagsOnly(['чоловік на годину', 'майстер на годину', 'дрібний ремонт', 'виклик майстра']),
      cleaning: tagsOnly(['прибирання', 'клінінг', 'хімчистка меблів', 'миття вікон', 'чистка килимів']),
      gas_appliances: tagsOnly(['газовий котел', 'газова колонка', 'газова плита']),
      renovation: tagsOnly(['штукатур', 'маляр', 'плиточник', 'шпалери', 'гіпсокартон', 'ламінат']),
      locksmith: tagsOnly(['відкрити двері', 'врізка замка', 'врізка замків']),
      generators: sub(
        'Генератори та резервне живлення',
        ['генератор', 'ремонт генератора', 'то генератора', 'безперебійник', 'інвертор', 'зарядна станція', 'резервне живлення'],
        ['Ремонт генератора', 'ТО генератора', 'Встановлення резервного живлення']
      ),
      windows: sub(
        'Вікна, ролети і скло',
        ['металопластикові вікна', 'гаражні ролети', 'скляр', 'склопакет', 'ролети'],
        ['Ремонт вікон', 'Гаражні ролети', 'Заміна склопакета']
      ),
      water_filters: sub(
        'Фільтри води',
        ['фільтр води', 'осмос', 'водоочищення'],
        ['Встановлення фільтра води', 'Обслуговування осмосу']
      ),
      heating: sub(
        'Опалення і пічники',
        ['пічник', 'твердопаливний котел', 'опалення'],
        ['Кладка печі', 'Обслуговування котла на твердому паливі']
      ),
      roofing: sub(
        'Покрівля і фасади',
        ['покрівля', 'фасад', 'утеплення'],
        ['Ремонт покрівлі', 'Утеплення фасаду']
      ),
      welding: sub('Зварювальні роботи', ['зварювання', 'зварювальник'], ['Зварювальні роботи']),
      security: sub(
        'Відеоспостереження і домофони',
        ['відеоспостереження', 'камери спостереження', 'сигналізація', 'домофон', 'встановити домофон'],
        ['Встановлення камер', 'Ремонт домофона']
      ),
    },
  },
  furniture: {
    subcats: {
      custom_furniture: tagsOnly(['мебляр', 'меблі на замовлення']),
      assembly: tagsOnly(['збирання меблів', 'збірка меблів']),
      upholstery: tagsOnly(['перетяжка меблів', 'перетяжка дивана']),
    },
  },
  repair: {
    subcats: {
      phones: tagsOnly(['ремонт телефона', 'ремонт телефону', 'ремонт айфона']),
      computers: tagsOnly(['ремонт ноутбука', 'ремонт компʼютера', 'ноутбук']),
      shoes: tagsOnly(['ремонт взуття', 'взуття']),
      atelier: tagsOnly(['ательє', 'ремонт одягу', 'ремонт шуб', 'шуба']),
      keys: tagsOnly(['дублікат ключів', 'виготовлення ключів']),
      watches_jewelry: tagsOnly(['ювелір', 'ремонт годинника']),
      appliances: tagsOnly(['пральна машина', 'холодильник', 'бойлер']),
      cartridge: sub(
        'Заправка картриджів',
        [
          'картридж',
          'картриджа',
          'катридж',
          'катриджа',
          'заправка картриджів',
          'заправка катриджа',
          'заправка картриджа',
          'ремонт принтера',
        ],
        ['Заправка картриджа', 'Ремонт принтера']
      ),
      electronics: sub(
        'Ремонт електроприладів',
        ['ремонт електроприладів', 'дрібна електроніка'],
        ['Ремонт електроприладу']
      ),
      umbrellas: sub('Ремонт парасольок', ['ремонт парасольок', 'парасолька'], ['Ремонт парасольки']),
      bikes: sub(
        'Велосипеди, самокати і візочки',
        ['ремонт велосипеда', 'ремонт самоката', 'ремонт візочка', 'колесо візочка'],
        ['Ремонт велосипеда', 'Ремонт дитячого візочка']
      ),
    },
  },
  auto: {
    subcats: {
      tyres: tagsOnly([
        'спустило колесо',
        'пробив колесо',
        'резина',
        'покришки',
        'шиномонтаж',
        'у мене спустило колесо',
      ]),
      wash: tagsOnly(['автомийка', 'детейлінг']),
      maintenance: tagsOnly(['заміна масла', 'планове то']),
      auto_repair: tagsOnly(['сто', 'автосервіс']),
      auto_electric: tagsOnly(['генератор авто', 'генератор автомобіля', 'стартер', 'автоелектрик']),
      tow: tagsOnly(['евакуатор']),
      auto_alarm: sub(
        'Автосигналізація і автозвук',
        ['автосигналізація', 'відеореєстратор', 'автозвук'],
        ['Встановлення автосигналізації', 'Встановлення відеореєстратора']
      ),
      auto_inspect: sub(
        'Автопідбір',
        ['автопідбір', 'перевірка авто перед купівлею', 'підбір авто'],
        ['Перевірка авто перед купівлею']
      ),
    },
  },
  beauty: {
    subcats: {
      nails: tagsOnly(['манікюр', 'педикюр', 'нігті']),
      barber: tagsOnly(['барбер', 'барбершоп', 'чоловіча стрижка', 'чоловіча перукарня', 'чоловічий перукар', 'постригтися']),
      hair: tagsOnly(['перукар', 'перукарня', 'жіноча стрижка', 'фарбування']),
      brows: tagsOnly(['брови', 'вії', 'нарощування вій']),
      podology: sub('Подолог', ['подолог', 'медичний педикюр'], ['Медичний педикюр']),
      tattoo: sub('Тату і пірсинг', ['тату', 'пірсинг', 'татуювання'], ['Тату', 'Пірсинг']),
      solarium: sub('Солярій', ['солярій'], ['Солярій']),
    },
  },
  medical: {
    subcats: {
      dentistry: tagsOnly([
        'зубний',
        'зубного',
        'зубний лікар',
        'дантист',
        'стоматолог',
        'стоматологія',
        'зуби',
      ]),
      therapy: tagsOnly(['сімейний лікар', 'терапевт']),
      pediatrics: tagsOnly(['педіатр']),
      ent: tagsOnly(['лор', 'отоларинголог']),
      ophthalmology: tagsOnly(['офтальмолог', 'окуліст', 'оптика']),
      dermatology: tagsOnly(['дерматолог']),
      physiotherapy: tagsOnly(['реабілітолог', 'реабілітолог додому', 'фізіотерапія']),
      psychology: tagsOnly(['психолог', 'психотерапевт']),
      neurology: sub(
        'Невролог',
        ['невролог', 'невропатолог', 'блокада'],
        ['Консультація невролога', 'Виклик невролога додому']
      ),
      gynecology: sub('Гінеколог', ['гінеколог'], ['Консультація гінеколога']),
      cardiology: sub('Кардіолог', ['кардіолог'], ['Консультація кардіолога']),
      specialists: sub(
        'Вузькі спеціалісти',
        ['ендокринолог', 'гастроентеролог', 'уролог'],
        ['Консультація вузького спеціаліста']
      ),
      nurse_home: sub(
        'Медсестра додому',
        ['медсестра додому', 'уколи додому', 'крапельниця додому'],
        ['Уколи додому', 'Крапельниця додому']
      ),
      speech_therapy: sub('Логопед', ['логопед'], ['Заняття з логопедом']),
    },
  },
  legal: {
    name: 'Юридичні та фінансові послуги',
    icon: '⚖️',
    subcats: {
      notary: sub(
        'Нотаріус',
        ['нотаріус', 'нотаріуса', 'довіреність', 'заповіт', 'спадщина', 'засвідчення'],
        ['Нотаріальна дія', 'Довіреність']
      ),
      lawyer: sub(
        'Юристи',
        ['юрист', 'юриста', 'юрисконсульт', 'юридична консультація'],
        ['Юридична консультація']
      ),
      advocate: sub(
        'Адвокати',
        ['адвокат', 'адвоката', 'захисник'],
        ['Адвокатський захист']
      ),
      realtor: sub(
        'Нерухомість і рієлтори',
        ['рієлтор', 'юрист з нерухомості'],
        ['Супровід угоди з нерухомості']
      ),
      military_law: sub(
        'Військовий юрист',
        ['військовий юрист', 'мобілізація юрист', 'тцк юрист'],
        ['Консультація військового юриста']
      ),
      family_law: sub(
        'Сімейний юрист',
        ['сімейний юрист', 'розлучення', 'аліменти'],
        ['Сімейна справа']
      ),
      accounting: sub(
        'Бухгалтер і ФОП',
        ['бухгалтер', 'податковий консультант', 'фоп бухгалтер'],
        ['Бухгалтер для ФОП']
      ),
      accountant: sub('Бухгалтерські послуги', ['бухгалтерські послуги'], ['Бухгалтер для ФОП']),
      appraisal: sub('Оцінювач майна', ['оцінювач', 'оцінка майна'], ['Оцінка майна']),
      insurance: sub('Страховий агент', ['страховий агент', 'страховка'], ['Страховий поліс']),
      translation: sub(
        'Перекладач',
        ['перекладач', 'присяжний переклад', 'апостиль'],
        ['Письмовий переклад', 'Апостиль']
      ),
      detective: sub('Детектив', ['детектив', 'розшук'], ['Детективні послуги']),
    },
  },
  education: {
    subcats: {
      tutoring: tagsOnly(['репетитор', 'репетитор математики']),
      languages: tagsOnly(['англійська для дітей', 'мовна школа']),
      driving: tagsOnly(['автошкола']),
      languages_adults: sub(
        'Англійська для дорослих',
        ['англійська для дорослих', 'розмовна англійська', 'вчитель англійської'],
        ['Англійська для дорослих']
      ),
      preschool: sub(
        'Підготовка до школи',
        ['підготовка до школи'],
        ['Підготовка до школи']
      ),
      kids_speech: sub(
        'Логопед для дітей',
        ['логопед для дітей'],
        ['Логопед для дітей']
      ),
      music: sub(
        'Музичні уроки',
        ['уроки гітари', 'уроки фортепіано', 'уроки вокалу'],
        ['Урок музики']
      ),
      adult_courses: sub(
        'Курси для дорослих',
        ['курси для дорослих', 'підвищення кваліфікації'],
        ['Курс для дорослих']
      ),
    },
  },
  pets: {
    subcats: {
      vet: tagsOnly(['ветеринар', 'ветеренар', 'ветлікар', 'ветклініка', 'ветлікар']),
      grooming: tagsOnly(['грумінг', 'стрижка собак']),
      pet_nanny: sub(
        'Зооняня і перевезення тварин',
        ['зооняня', 'перевезення тварин', 'вигул собак'],
        ['Вигул собаки', 'Перевезення тварини']
      ),
    },
  },
  it: {
    name: 'IT та цифрові послуги',
    icon: '💻',
    subcats: {
      sysadmin: sub(
        'Системний адміністратор',
        ['системний адміністратор', 'сисадмін', 'налаштування компʼютера'],
        ['Налаштування компʼютера', 'Налаштування мережі']
      ),
      wifi: sub(
        'Інтернет і Wi-Fi',
        ['налаштування wifi', 'налаштування wi fi', 'роутер', 'підключення інтернету'],
        ['Налаштування роутера']
      ),
      websites: sub('Створення сайтів', ['створення сайту', 'зробити сайт'], ['Створення сайту']),
      smart_tv: sub(
        'Смартфони і телевізори',
        ['smart tv', 'налаштування телевізора', 'налаштування смартфона'],
        ['Налаштування телевізора']
      ),
      data_recovery: sub('Відновлення даних', ['відновлення даних', 'відновити файли'], ['Відновлення даних']),
      digital_help: sub(
        'Цифрова допомога',
        ['дія допомога', 'онлайн банкінг для літніх', 'допомога з дія'],
        ['Допомога з Дія']
      ),
    },
  },
  events: {
    name: 'Свята, фото і музика',
    icon: '🎉',
    subcats: {
      photo: sub('Фотограф', ['фотограф', 'фотосесія'], ['Фотосесія']),
      photo_video: sub('Фотограф і відеограф', ['фото та відео', 'відеозйомка події'], ['Фотосесія', 'Відеозйомка']),
      video: sub('Відеограф', ['відеограф', 'зйомка відео'], ['Відеозйомка']),
      host: sub('Ведучий і аніматори', ['тамада', 'ведучий', 'аніматор'], ['Ведучий на свято']),
      musicians: sub(
        'Музиканти на свято',
        ['акордеоніст', 'діджей', 'музиканти на свято'],
        ['Музикант на свято']
      ),
      instrument_tuning: sub(
        'Налаштування музичних інструментів',
        ['акордеон', 'настройка піаніно', 'налаштування піаніно', 'настройка фортепіано', 'налаштування гітари'],
        ['Налаштування піаніно', 'Налаштування акордеона']
      ),
      balloons: sub('Оформлення кульками', ['повітряні кульки', 'кульки на свято'], ['Оформлення кульками']),
      florist: sub('Квіти і флорист', ['флорист', 'букет'], ['Букет на замовлення']),
      party: sub('Організація свят', ['організація свята', 'організація дня народження'], ['Організація свята']),
    },
  },
  sport: {
    subcats: {
      fitness: tagsOnly(['фітнес', 'йога', 'персональний тренер']),
      gear: sub('Прокат спорядження', ['прокат спорядження', 'оренда спорядження'], ['Прокат спорядження']),
    },
  },
  food: {
    subcats: {
      cakes: tagsOnly(['торт на замовлення', 'торти']),
      catering: tagsOnly(['кейтеринг']),
    },
  },
  moving: {
    name: 'Перевезення і допомога',
    icon: '🚚',
    subcats: {
      movers: sub('Вантажники', ['вантажники', 'вантажник'], ['Послуги вантажників']),
      relocation: sub('Переїзд', ['переїзд квартири', 'переїзд офісу', 'квартирний переїзд'], ['Квартирний переїзд']),
      cargo_taxi: sub('Вантажне таксі', ['вантажне таксі', 'вантажне таксі київ'], ['Вантажне таксі']),
      junk: sub(
        'Вивіз сміття і меблів',
        ['вивіз сміття', 'вивіз старих меблів', 'вивіз меблів'],
        ['Вивіз старих меблів']
      ),
      courier: sub('Курʼєр', ['курʼєр', 'курєр', 'доставка документів'], ['Курʼєрська доставка']),
      lift_service: sub('Ліфти', ['ремонт ліфта', 'майстер з ліфтів'], ['Ремонт ліфта']),
    },
  },
  rental: {
    subcats: {
      equipment: tagsOnly(['оренда генератора', 'генератор в оренду']),
      tools: tagsOnly(['оренда інструменту']),
    },
  },
};

const AMBIGUOUS = new Set([
  'ремонт',
  'майстер',
  'послуга',
  'київ',
  'авто',
  'дім',
  'масло',
  'масла',
]);

/** Короткі, але однозначні запити, які інакше відсікає поріг у 4 літери. */
const SHORT_OK = new Set(['лор']);

function normalizePhrase(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[''`]/g, "'")
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(text, phrase) {
  if (!text || !phrase) return false;
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(phrase)}(?=\\s|$)`, 'u');
  return re.test(text);
}

let synonymCache = null;

function collectSynonyms() {
  if (synonymCache) return synonymCache;
  const rows = [];
  const seen = new Map();
  const conflicts = [];
  for (const [catKey, cat] of Object.entries(OVERLAY)) {
    for (const [subKey, subDef] of Object.entries(cat.subcats || {})) {
      const phrases = [subDef.name, ...(subDef.tags || [])];
      for (const raw of phrases) {
        const phrase = normalizePhrase(raw);
        if (!phrase || AMBIGUOUS.has(phrase)) continue;
        if (phrase.length < 4 && !SHORT_OK.has(phrase)) continue;
        const target = `${catKey}/${subKey}`;
        const prev = seen.get(phrase);
        if (prev && prev !== target) {
          conflicts.push({ phrase, a: prev, b: target });
          continue;
        }
        if (prev) continue;
        seen.set(phrase, target);
        rows.push({
          phrase,
          category: catKey,
          subcategory: subKey,
          words: phrase.split(' ').length,
        });
      }
    }
  }
  rows.sort((a, b) => b.phrase.length - a.phrase.length || a.phrase.localeCompare(b.phrase, 'uk'));
  synonymCache = { rows, conflicts };
  return synonymCache;
}

function matchSynonymPhrase(text) {
  const norm = normalizePhrase(text);
  if (!norm) return null;
  for (const row of collectSynonyms().rows) {
    if (norm === row.phrase || containsWholePhrase(norm, row.phrase)) return row;
  }
  return null;
}

function singleWordSynonyms() {
  return collectSynonyms().rows.filter((row) => row.words === 1 && row.phrase.length >= 5);
}

function mergeCatalog(base) {
  const src = base && typeof base === 'object' ? base : {};
  const out = {};
  for (const key of Object.keys(src)) {
    const cat = src[key];
    if (!cat || typeof cat !== 'object') continue;
    out[key] = { ...cat, subcats: { ...(cat.subcats || {}) } };
  }
  for (const [key, patch] of Object.entries(OVERLAY)) {
    if (!out[key]) {
      out[key] = {
        name: patch.name || EXISTING[key]?.name || key,
        icon: patch.icon || '',
        subcats: {},
      };
    } else {
      out[key] = { ...out[key], subcats: { ...(out[key].subcats || {}) } };
    }
    for (const [subKey, subDef] of Object.entries(patch.subcats || {})) {
      const prev = out[key].subcats[subKey];
      if (!prev) {
        out[key].subcats[subKey] = {
          name: subDef.name || subKey,
          tags: Array.isArray(subDef.tags) ? subDef.tags.slice() : [],
          items: Array.isArray(subDef.items) ? subDef.items.map((item) => ({ ...item })) : [],
        };
        continue;
      }
      const tags = [...new Set([...(prev.tags || []), ...(subDef.tags || [])])];
      out[key].subcats[subKey] = { ...prev, tags };
    }
  }
  return out;
}

function registrationGroups() {
  return GROUPS.map((group) => ({
    id: group.id,
    name: group.name,
    categories: group.categories.map((catKey) => {
      const existing = EXISTING[catKey];
      const overlay = OVERLAY[catKey];
      const subs = [];
      const seen = new Set();
      for (const [key, name] of Object.entries(existing?.subs || {})) {
        seen.add(key);
        subs.push({ key, name });
      }
      for (const [key, subDef] of Object.entries(overlay?.subcats || {})) {
        if (seen.has(key) || !subDef.name) continue;
        subs.push({ key, name: subDef.name });
      }
      return {
        key: catKey,
        name: existing?.name || overlay?.name || catKey,
        subs,
      };
    }),
  }));
}

function publicOverlay() {
  const categories = {};
  for (const [key, patch] of Object.entries(OVERLAY)) {
    const subcats = {};
    for (const [subKey, subDef] of Object.entries(patch.subcats || {})) {
      const row = {};
      if (subDef.name) row.name = subDef.name;
      if (Array.isArray(subDef.tags) && subDef.tags.length) row.tags = subDef.tags;
      if (Array.isArray(subDef.items) && subDef.items.length) row.items = subDef.items;
      subcats[subKey] = row;
    }
    const cat = { subcats };
    if (patch.name) cat.name = patch.name;
    if (patch.icon) cat.icon = patch.icon;
    categories[key] = cat;
  }
  return categories;
}

function publicTaxonomy() {
  return {
    groups: registrationGroups(),
    chips: FIRST_CHIPS.map((chip) => ({ ...chip })),
    pins: { ...PIN_BY_CATEGORY },
    pinColors: { ...PIN_COLORS },
    disclaimers: { ...DISCLAIMERS },
    icons: { ...ICONS },
    categories: publicOverlay(),
  };
}

function disclaimerFor(categoryKey) {
  return DISCLAIMERS[categoryKey] || '';
}

function resolveProviderCategory(input, baseCatalog) {
  const catalog = mergeCatalog(baseCatalog || {});
  let categoryKey = String(input?.categoryKey || '').trim();
  const subcategoryKey = String(input?.subcategoryKey || '').trim();
  const otherService = String(input?.otherService || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  if (categoryKey === '__other__') categoryKey = '';
  if (categoryKey && !catalog[categoryKey]) {
    return { ok: false, error: 'Оберіть категорію зі списку' };
  }
  if (subcategoryKey && !catalog[categoryKey]?.subcats?.[subcategoryKey]) {
    return { ok: false, error: 'Оберіть послугу зі списку' };
  }
  const licenseNote =
    categoryKey === 'medical' || categoryKey === 'legal'
      ? String(input?.licenseNote || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80)
      : '';
  let serviceSubcategories = [];
  if (categoryKey && subcategoryKey) {
    const services = (catalog[categoryKey].subcats[subcategoryKey].items || [])
      .map((item) => String(item?.name || '').trim())
      .filter(Boolean);
    if (services.length) {
      serviceSubcategories = [{ category: categoryKey, subcategory: subcategoryKey, services }];
    }
  }
  return {
    ok: true,
    serviceCategories: categoryKey ? [categoryKey] : [],
    serviceSubcategories,
    otherService,
    licenseNote,
    needsModeration: Boolean(otherService || licenseNote),
  };
}

module.exports = {
  DISCLAIMERS,
  FIRST_CHIPS,
  GROUPS,
  PIN_COLORS,
  PIN_BY_CATEGORY,
  mergeCatalog,
  publicTaxonomy,
  disclaimerFor,
  resolveProviderCategory,
  matchSynonymPhrase,
  singleWordSynonyms,
  collectSynonyms,
  normalizePhrase,
};
