(() => {
  'use strict';

  const baseOrder = window.ORDER_DATA;
  if (!baseOrder) {
    return;
  }

  const demoOrders = Array.isArray(window.DEMO_ORDERS) ? window.DEMO_ORDERS : [];
  const builtinOrders = [baseOrder, ...demoOrders];

  const STATE_ORDER = ['new', 'processing', 'offer_ready', 'awaiting_payment', 'paid'];
  const THEME_KEY = 'buyer-cabinet-theme';
  const CUSTOM_ORDERS_KEY = 'buyer-cabinet-custom-orders';
  const ORDER_STATES_KEY = 'buyer-cabinet-order-states';
  const ORDER_EDITS_KEY = 'buyer-cabinet-order-edits';
  const MAX_CUSTOM_ORDERS = 50;
  const MAX_ITEM_NAME = 120;
  const MAX_COMMENT = 300;
  const MAX_QUANTITY = 9999;
  const MAX_SUPPLIER_NAME = 160;
  const MAX_SUPPLIER_SKU = 40;
  const MAX_PRICE_KOPECKS = 1000000000;
  const UNITS = ['шт.', 'м', 'кг', 'л', 'компл.', 'упак.'];
  const SHIPPING_ETA_OPTIONS = [
    '2-3 рабочих дня после оплаты',
    '3-5 рабочих дней после оплаты',
    '5-7 рабочих дней после оплаты',
    '7-10 рабочих дней после оплаты',
  ];

  /* Справочник позиций для выпадающего списка: чистим данные на входе. */
  const productCatalog = (() => {
    const source = Array.isArray(window.PRODUCT_CATALOG) ? window.PRODUCT_CATALOG : [];
    const seen = new Set();
    const list = [];

    source.forEach((entry) => {
      if (!entry || typeof entry !== 'object') {
        return;
      }
      const name = typeof entry.name === 'string'
        ? entry.name.trim().replace(/\s+/g, ' ').slice(0, MAX_ITEM_NAME)
        : '';
      const key = name.toLowerCase();
      if (!name || seen.has(key)) {
        return;
      }
      seen.add(key);
      list.push({
        name,
        unit: UNITS.includes(entry.unit) ? entry.unit : UNITS[0],
      });
    });

    return list;
  })();

  const moneyFormatters = new Map();
  const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  /* ---------- Хранилище браузера ---------- */

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      return false;
    }
  }

  /* ---------- Форматирование и расчёты ---------- */

  function formatMoney(kopecks) {
    const fractionDigits = kopecks % 100 === 0 ? 0 : 2;
    if (!moneyFormatters.has(fractionDigits)) {
      moneyFormatters.set(fractionDigits, new Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: baseOrder.currency || 'RUB',
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      }));
    }
    return moneyFormatters.get(fractionDigits).format(kopecks / 100);
  }

  function formatOrderDate(value) {
    if (!value) {
      return '';
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return dateFormatter.format(date);
  }

  function pluralize(count, one, few, many) {
    const mod10 = count % 10;
    const mod100 = count % 100;

    if (mod10 === 1 && mod100 !== 11) {
      return one;
    }
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
      return few;
    }
    return many;
  }

  function formatPositionCount(count) {
    return `${count} ${pluralize(count, 'позиция', 'позиции', 'позиций')}`;
  }

  /* Склонение «N позиций» в родительном падеже: «из 4 позиций», «из 1 позиции». */
  function formatPositionGenitive(count) {
    return `${count} ${pluralize(count, 'позиции', 'позиций', 'позиций')}`;
  }

  function formatMatchedPhrase(count) {
    return `${count} ${pluralize(count, 'подобранная позиция', 'подобранные позиции', 'подобранных позиций')}`;
  }

  function formatMatchedAccusative(count) {
    return `${count} ${pluralize(count, 'подобранную позицию', 'подобранные позиции', 'подобранных позиций')}`;
  }

  function formatMatchedDative(count) {
    return `${count} ${count === 1 ? 'оценённой позиции' : 'оценённым позициям'}`;
  }

  function formatNumberList(numbers) {
    if (numbers.length <= 1) {
      return numbers.map((number) => `№${number}`).join('');
    }
    if (numbers.length === 2) {
      return `№${numbers[0]} и №${numbers[1]}`;
    }
    return numbers.map((number) => `№${number}`).join(', ');
  }

  function calculateMetrics(items) {
    return items.reduce((acc, item) => {
      acc.totalCount += 1;

      if (item.status === 'matched' && Number.isFinite(item.unitPriceKopecks) && Number.isFinite(item.lineTotalKopecks)) {
        acc.matchedCount += 1;
        acc.matchedUnits += item.quantity;
        acc.totalKopecks += item.lineTotalKopecks;
      } else {
        acc.pendingCount += 1;
        acc.pendingUnits += item.quantity;
      }

      return acc;
    }, {
      matchedCount: 0,
      pendingCount: 0,
      totalCount: 0,
      matchedUnits: 0,
      pendingUnits: 0,
      totalKopecks: 0,
    });
  }

  function getPendingItems(order) {
    return order.items.filter((item) => item.status !== 'matched');
  }

  function getMatchedItems(order) {
    return order.items.filter((item) => item.status === 'matched');
  }

  /* Сводка количества по единицам измерения: «102 шт.» или «4 шт., 3 м». */
  function formatUnitsBreakdown(items) {
    const counts = new Map();
    items.forEach((item) => {
      counts.set(item.unit, (counts.get(item.unit) || 0) + item.quantity);
    });
    return Array.from(counts.entries())
      .map(([unit, count]) => `${count} ${unit}`)
      .join(', ');
  }

  /* Цена из поля администратора: рубли с копейками через запятую или точку → целые копейки. */
  function parsePriceToKopecks(raw) {
    const text = String(raw || '').trim().replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
      return null;
    }
    const [whole, fraction = ''] = text.split('.');
    const wholeNumber = Number(whole);
    if (!Number.isSafeInteger(wholeNumber)) {
      return null;
    }
    const kopecks = wholeNumber * 100 + Number((fraction + '00').slice(0, 2));
    if (!Number.isInteger(kopecks) || kopecks <= 0 || kopecks > MAX_PRICE_KOPECKS) {
      return null;
    }
    return kopecks;
  }

  function sanitizeMatchedItemData(entry, quantity) {
    if (!entry || typeof entry !== 'object' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return null;
    }
    const supplierName = typeof entry.supplierName === 'string'
      ? entry.supplierName.trim().replace(/\s+/g, ' ').slice(0, MAX_SUPPLIER_NAME)
      : '';
    const unitPriceKopecks = Number(entry.unitPriceKopecks);
    if (!supplierName
      || !Number.isInteger(unitPriceKopecks)
      || unitPriceKopecks <= 0
      || unitPriceKopecks > MAX_PRICE_KOPECKS) {
      return null;
    }
    const supplierSku = typeof entry.supplierSku === 'string'
      ? entry.supplierSku.trim().replace(/\s+/g, ' ').slice(0, MAX_SUPPLIER_SKU)
      : '';
    const shippingEta = SHIPPING_ETA_OPTIONS.includes(entry.shippingEta)
      ? entry.shippingEta
      : SHIPPING_ETA_OPTIONS[1];
    return {
      supplierName,
      supplierSku: supplierSku || null,
      unitPriceKopecks,
      lineTotalKopecks: quantity * unitPriceKopecks,
      shippingEta,
    };
  }

  function isValidState(state) {
    return typeof state === 'string' && STATE_ORDER.includes(state);
  }

  function getDefaultState(order) {
    return isValidState(order.defaultState) ? order.defaultState : STATE_ORDER[0];
  }

  /* ---------- Пользовательские заявки: загрузка, проверка и сохранение ---------- */

  function sanitizeItems(rawItems) {
    if (!Array.isArray(rawItems)) {
      return [];
    }

    const items = [];
    rawItems.forEach((entry) => {
      if (!entry || typeof entry !== 'object') {
        return;
      }

      const name = typeof entry.clientName === 'string'
        ? entry.clientName.trim().replace(/\s+/g, ' ').slice(0, MAX_ITEM_NAME)
        : '';
      if (!name) {
        return;
      }

      const quantity = Number(entry.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
        return;
      }

      const unit = UNITS.includes(entry.unit) ? entry.unit : UNITS[0];
      const item = {
        id: items.length + 1,
        clientName: name,
        supplierName: null,
        supplierSku: null,
        quantity,
        unit,
        unitPriceKopecks: null,
        lineTotalKopecks: null,
        shippingEta: null,
        status: 'pending',
      };

      /* Сохраняем только корректный подобранный товар; итог пересчитываем из цены и количества. */
      if (entry.status === 'matched') {
        const matched = sanitizeMatchedItemData(entry, quantity);
        if (matched) {
          item.supplierName = matched.supplierName;
          item.supplierSku = matched.supplierSku;
          item.unitPriceKopecks = matched.unitPriceKopecks;
          item.lineTotalKopecks = matched.lineTotalKopecks;
          item.shippingEta = matched.shippingEta;
          item.status = 'matched';
        }
      }

      items.push(item);
    });

    return items;
  }

  function sanitizeCustomOrders(raw) {
    if (!Array.isArray(raw)) {
      return [];
    }

    const seenNumbers = new Set(builtinOrders.map((order) => String(order.number)));
    const result = [];

    raw.forEach((entry) => {
      if (result.length >= MAX_CUSTOM_ORDERS || !entry || typeof entry !== 'object') {
        return;
      }

      const number = String(entry.number || entry.id || '').trim();
      if (!/^\d{4,12}$/.test(number) || seenNumbers.has(number)) {
        return;
      }

      const items = sanitizeItems(entry.items);
      if (items.length === 0) {
        return;
      }

      const created = new Date(entry.createdAt);
      const createdAt = Number.isNaN(created.getTime()) ? new Date().toISOString() : created.toISOString();
      const comment = typeof entry.comment === 'string'
        ? entry.comment.trim().slice(0, MAX_COMMENT)
        : '';

      seenNumbers.add(number);
      result.push({
        id: number,
        number,
        createdAt,
        defaultState: 'new',
        isCustom: true,
        currency: baseOrder.currency || 'RUB',
        payer: baseOrder.payer,
        seller: baseOrder.seller,
        invoice: null,
        comment,
        items,
      });
    });

    return result;
  }

  function loadCustomOrders() {
    const raw = readStorage(CUSTOM_ORDERS_KEY);
    if (!raw) {
      return [];
    }
    try {
      return sanitizeCustomOrders(JSON.parse(raw));
    } catch (error) {
      return [];
    }
  }

  function persistCustomOrders() {
    return writeStorage(CUSTOM_ORDERS_KEY, JSON.stringify(customOrders));
  }

  /* Подбор администратора для встроенных заявок: храним только подобранные ожидающие позиции. */
  function sanitizeOrderEdits(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {};
    }
    const result = {};
    builtinOrders.forEach((order) => {
      const list = raw[order.id];
      if (!Array.isArray(list)) {
        return;
      }
      const edits = [];
      list.forEach((entry) => {
        if (!entry || typeof entry !== 'object') {
          return;
        }
        const itemId = Number(entry.id);
        const item = order.items.find((candidate) => candidate.id === itemId);
        if (!item || item.status === 'matched' || edits.some((edit) => edit.id === itemId)) {
          return;
        }
        const matched = sanitizeMatchedItemData(entry, item.quantity);
        if (!matched) {
          return;
        }
        edits.push({ id: itemId, ...matched });
      });
      if (edits.length > 0) {
        result[order.id] = edits;
      }
    });
    return result;
  }

  function loadOrderEdits() {
    const raw = readStorage(ORDER_EDITS_KEY);
    if (!raw) {
      return {};
    }
    try {
      return sanitizeOrderEdits(JSON.parse(raw));
    } catch (error) {
      return {};
    }
  }

  function applyBuiltinEdits(edits) {
    Object.entries(edits).forEach(([orderId, list]) => {
      const order = builtinOrders.find((candidate) => candidate.id === orderId);
      if (!order) {
        return;
      }
      list.forEach((edit) => {
        const item = order.items.find((candidate) => candidate.id === edit.id);
        if (!item || item.status === 'matched') {
          return;
        }
        item.supplierName = edit.supplierName;
        item.supplierSku = edit.supplierSku;
        item.unitPriceKopecks = edit.unitPriceKopecks;
        item.lineTotalKopecks = edit.lineTotalKopecks;
        item.shippingEta = edit.shippingEta;
        item.status = 'matched';
      });
    });
  }

  function parseSavedStates() {
    const raw = readStorage(ORDER_STATES_KEY);
    if (!raw) {
      return {};
    }
    try {
      const parsed = JSON.parse(raw);
      const result = {};
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        Object.keys(parsed).forEach((id) => {
          if (isValidState(parsed[id])) {
            result[id] = parsed[id];
          }
        });
      }
      return result;
    } catch (error) {
      return {};
    }
  }

  function persistSavedStates() {
    writeStorage(ORDER_STATES_KEY, JSON.stringify(savedStates));
  }

  /* ---------- Коллекция заявок и выбранная заявка ---------- */

  let builtinEdits = loadOrderEdits();
  applyBuiltinEdits(builtinEdits);

  function persistOrderEdits() {
    return writeStorage(ORDER_EDITS_KEY, JSON.stringify(builtinEdits));
  }

  let customOrders = loadCustomOrders();
  let savedStates = parseSavedStates();
  let currentOrder = null;
  let currentState = null;
  let orderItemUid = 0;
  let matchItemUid = 0;

  /* Новые заявки — сверху, затем исходная и демонстрационные. */
  function getAllOrders() {
    return [...customOrders, ...builtinOrders];
  }

  function findOrder(id) {
    if (id === null || id === undefined) {
      return null;
    }
    return getAllOrders().find((order) => order.id === String(id)) || null;
  }

  function getSavedState(order) {
    if (isValidState(savedStates[order.id])) {
      return savedStates[order.id];
    }
    return getDefaultState(order);
  }

  function setSavedState(order, state) {
    if (!isValidState(state)) {
      return;
    }
    savedStates[order.id] = state;
    persistSavedStates();
  }

  function removeSavedState(orderId) {
    delete savedStates[orderId];
    persistSavedStates();
  }

  function getNextOrderNumber() {
    const maxNumber = getAllOrders().reduce((max, order) => {
      const numeric = Number(String(order.number).replace(/\D/g, ''));
      return Number.isFinite(numeric) ? Math.max(max, numeric) : max;
    }, 0);
    return String(maxNumber + 1);
  }

  /* ---------- Счёт: есть ли сформированный документ и приложенный PDF ---------- */

  function getInvoiceInfo(order, state, metrics) {
    const raw = order.invoice && typeof order.invoice === 'object' ? order.invoice : null;
    const number = raw && raw.number ? String(raw.number) : `DEMO-${order.number}`;
    const invoiceState = state === 'awaiting_payment' || state === 'paid';
    const available = invoiceState && metrics.matchedCount > 0;

    return {
      number,
      invoiceState,
      available,
      isPaid: state === 'paid',
    };
  }

  /* ---------- DOM-хелперы: только createElement, textContent и setAttribute ---------- */

  function createEl(tag, options = {}) {
    const node = document.createElement(tag);

    if (options.className) {
      node.className = options.className;
    }
    if (options.text !== undefined) {
      node.textContent = options.text;
    }
    if (options.attrs) {
      Object.entries(options.attrs).forEach(([name, value]) => {
        if (value === null || value === undefined || value === false) {
          return;
        }
        node.setAttribute(name, value === true ? '' : String(value));
      });
    }

    return node;
  }

  function createIcon(name, extraClass = '') {
    return createEl('i', {
      className: `bi bi-${name}${extraClass ? ` ${extraClass}` : ''}`,
      attrs: { 'aria-hidden': 'true' },
    });
  }

  function setText(id, value) {
    const node = document.getElementById(id);
    if (node) {
      node.textContent = value;
    }
  }

  /* ---------- Модель статусов: тексты зависят от заявки и её позиций ---------- */

  function buildNewSummary({ metrics }) {
    if (metrics.matchedCount === 0) {
      return `${formatPositionCount(metrics.totalCount)} ${metrics.pendingCount === 1 ? 'ожидает' : 'ожидают'} подбора: цены и сроки появятся после обработки.`;
    }
    if (metrics.pendingCount === 0) {
      const allText = metrics.totalCount === 1
        ? 'Единственная позиция уже оценена'
        : `Все ${formatPositionCount(metrics.totalCount)} уже оценены`;
      return `${allText} — предварительный итог ${formatMoney(metrics.totalKopecks)}. Заявка принята в работу.`;
    }
    return `Предварительный подбор уже доступен: ${metrics.matchedCount} из ${metrics.totalCount} позиций оценены, ${formatPositionCount(metrics.pendingCount)} ${metrics.pendingCount === 1 ? 'ожидает' : 'ожидают'} подбора.`;
  }

  function buildProcessingSummary({ metrics }) {
    if (metrics.matchedCount === 0) {
      return `Менеджер проверяет состав заявки и подбирает товары. Пока ни одна из ${formatPositionGenitive(metrics.totalCount)} не оценена — цены и сроки появятся после подбора.`;
    }
    if (metrics.pendingCount === 0) {
      const allText = metrics.totalCount === 1
        ? 'Единственная позиция уже оценена'
        : `Все ${formatPositionCount(metrics.totalCount)} уже оценены`;
      return `Менеджер проверяет цены, наличие и сроки поставки. ${allText}.`;
    }
    return `Менеджер проверяет цены, наличие и сроки поставки. ${metrics.matchedCount} из ${metrics.totalCount} позиций уже оценены, ${formatPositionCount(metrics.pendingCount)} ${metrics.pendingCount === 1 ? 'ожидает' : 'ожидают'} подбора.`;
  }

  function buildOfferSummary({ metrics }) {
    if (metrics.matchedCount === 0) {
      return `Предложение ещё не сформировано: ни одна из ${formatPositionGenitive(metrics.totalCount)} пока не оценена.`;
    }
    const total = formatMoney(metrics.totalKopecks);
    if (metrics.pendingCount === 0) {
      return `Предложение по ${formatMatchedDative(metrics.matchedCount)} готово. Итог ${total} — все позиции оценены.`;
    }
    const pendingPhrase = metrics.pendingCount === 1
      ? 'одна позиция'
      : `${metrics.pendingCount} ${pluralize(metrics.pendingCount, 'позиция', 'позиции', 'позиций')}`;
    return `Предложение по ${formatMatchedDative(metrics.matchedCount)} готово. Итог ${total} — предварительный: ${pendingPhrase} ещё ${metrics.pendingCount === 1 ? 'ожидает' : 'ожидают'} подбора.`;
  }

  function buildAwaitingSummary(ctx) {
    const { order, metrics, invoice } = ctx;
    if (metrics.matchedCount === 0) {
      return 'Счёт пока не сформирован: ни одна позиция не оценена. Дождитесь подбора — после него счёт появится в этом разделе.';
    }
    const base = `Счёт ${invoice.number} выставлен на ${formatMatchedAccusative(metrics.matchedCount)}.`;
    return base + buildAwaitingPendingTail(metrics, getPendingItems(order));
  }

  function buildAwaitingPendingTail(metrics, pendingItems) {
    if (metrics.pendingCount === 0) {
      return ' Все позиции заявки включены в счёт.';
    }
    const refs = formatNumberList(pendingItems.map((item) => item.id));
    if (pendingItems.length === 1) {
      return ` Позиция ${refs} в счёт не включена — она по-прежнему ожидает подбора.`;
    }
    return ` Позиции ${refs} в счёт не включены — они по-прежнему ожидают подбора.`;
  }

  function buildPaidSummary({ metrics, invoice }) {
    if (metrics.matchedCount === 0) {
      return 'Оплата отмечена, но в заявке пока нет оценённых позиций: счёт по ним не формировался.';
    }
    if (metrics.pendingCount === 0) {
      return `Оплата по счёту ${invoice.number} получена. Все позиции включены в счёт; сроки отгрузки указаны в составе заявки.`;
    }
    return `Оплата по счёту ${invoice.number} получена. Сроки отгрузки по каждой позиции указаны в составе заявки.`;
  }

  function buildAwaitingAction(ctx) {
    const { metrics, invoice } = ctx;
    if (metrics.matchedCount === 0) {
      return {
        variant: 'info',
        icon: 'info-circle-fill',
        title: 'Что дальше',
        text: 'Счёт появится после того, как менеджер подберёт и оценит хотя бы одну позицию. Оплата пока не требуется.',
        links: [
          { type: 'anchor', href: '#items', label: 'Перейти к составу заявки', icon: 'arrow-down', className: 'btn-primary' },
        ],
      };
    }

    const links = [
      { type: 'open', label: 'Открыть счёт', icon: 'box-arrow-up-right', className: 'btn-primary' },
      { type: 'modal', label: 'Как оплатить?', icon: 'question-circle', className: 'btn-light' },
    ];

    return {
      variant: 'warning',
      icon: 'exclamation-triangle-fill',
      title: 'Нужно ваше действие',
      text: 'Откройте счёт и оплатите его. После поступления оплаты заказ перейдёт к отгрузке.',
      links,
    };
  }

  function buildPaidAction(ctx) {
    const { order, metrics } = ctx;
    const pendingItems = getPendingItems(order);
    const links = [{
      type: 'anchor',
      href: '#items',
      label: metrics.matchedCount > 0 ? 'Посмотреть сроки отгрузки' : 'Перейти к составу заявки',
      icon: 'arrow-down',
      className: 'btn-primary',
    }];

    if (metrics.matchedCount === 0) {
      return {
        variant: 'info',
        icon: 'info-circle-fill',
        title: 'Что дальше',
        text: 'Действий с вашей стороны не требуется. Оплата отмечена, но счёт по неоценённым позициям не формировался.',
        links,
      };
    }

    let text;
    if (pendingItems.length === 0) {
      text = 'Действий с вашей стороны не требуется. Все позиции включены в оплаченный счёт.';
    } else if (pendingItems.length === 1) {
      text = `Действий с вашей стороны не требуется. Позиция №${pendingItems[0].id} в оплаченный счёт не входит и всё ещё ожидает подбора.`;
    } else {
      const refs = formatNumberList(pendingItems.map((item) => item.id));
      text = `Действий с вашей стороны не требуется. Позиции ${refs} в оплаченный счёт не входят и всё ещё ожидают подбора.`;
    }

    return {
      variant: 'success',
      icon: 'check-circle-fill',
      title: 'Оплата получена',
      text,
      links,
    };
  }

  const STATUS_META = {
    new: {
      label: 'Заявка получена',
      badgeClass: 'text-bg-secondary',
      icon: 'inbox',
      track: 'Обработка заявки',
      trackIcon: 'gear',
      headline: () => 'Заявка зарегистрирована',
      summary: buildNewSummary,
      action: () => ({
        variant: 'info',
        icon: 'info-circle-fill',
        title: 'Что дальше',
        text: 'Менеджер проверит состав заявки и подготовит предложение. Ваше участие сейчас не требуется.',
        links: [
          { type: 'anchor', href: '#items', label: 'Перейти к составу заявки', icon: 'arrow-down', className: 'btn-primary' },
        ],
      }),
      processBadge: { label: 'Получена', className: 'text-bg-secondary' },
      paymentBadge: { label: 'Не выставлен', className: 'text-bg-secondary' },
      processStep: 0,
      invoiceBadge: 'Не выставлен',
      invoiceTitle: 'Счёт ещё не выставлен',
      invoiceText: 'Счёт появится здесь после того, как менеджер подготовит предложение. Оплата пока не требуется.',
      invoiceIcon: 'receipt',
    },
    processing: {
      label: 'Подбираем товары',
      badgeClass: 'text-bg-primary',
      icon: 'search',
      track: 'Обработка заявки',
      trackIcon: 'gear',
      headline: () => 'Идёт подбор и проверка',
      summary: buildProcessingSummary,
      action: () => ({
        variant: 'info',
        icon: 'info-circle-fill',
        title: 'Что дальше',
        text: 'Мы сообщим, когда предложение будет готово. Действий с вашей стороны пока не требуется.',
        links: [
          { type: 'anchor', href: '#items', label: 'Перейти к составу заявки', icon: 'arrow-down', className: 'btn-primary' },
        ],
      }),
      processBadge: { label: 'В работе', className: 'text-bg-primary' },
      paymentBadge: { label: 'Не выставлен', className: 'text-bg-secondary' },
      processStep: 1,
      invoiceBadge: 'Не выставлен',
      invoiceTitle: 'Счёт ещё не выставлен',
      invoiceText: 'Счёт появится здесь после того, как менеджер подготовит предложение. Оплата пока не требуется.',
      invoiceIcon: 'receipt',
    },
    offer_ready: {
      label: 'Предложение готово',
      badgeClass: 'text-bg-info',
      icon: 'file-earmark-check',
      track: 'Обработка заявки',
      trackIcon: 'gear',
      headline: () => 'Предложение сформировано',
      summary: buildOfferSummary,
      action: () => ({
        variant: 'info',
        icon: 'info-circle-fill',
        title: 'Что дальше',
        text: 'Следующий шаг — выставим счёт. Когда он появится в разделе «Счёт и оплата», здесь понадобится ваше действие.',
        links: [
          { type: 'anchor', href: '#items', label: 'Проверить состав заявки', icon: 'arrow-down', className: 'btn-primary' },
        ],
      }),
      processBadge: { label: 'Предложение готово', className: 'text-bg-info' },
      paymentBadge: { label: 'Готовится', className: 'text-bg-secondary' },
      processStep: 2,
      invoiceBadge: 'Готовится',
      invoiceTitle: 'Счёт готовится к выставлению',
      invoiceText: 'Предложение сформировано. Следующий шаг — выставить счёт: он появится здесь и его можно будет открыть в новой вкладке.',
      invoiceIcon: 'file-earmark-check',
    },
    awaiting_payment: {
      label: 'Счёт ожидает оплаты',
      badgeClass: 'text-bg-warning',
      icon: 'hourglass-split',
      track: 'Оплата',
      trackIcon: 'credit-card',
      headline: () => 'Осталось оплатить счёт',
      summary: buildAwaitingSummary,
      action: buildAwaitingAction,
      processBadge: { label: 'Предложение готово', className: 'text-bg-info' },
      paymentBadge: { label: 'Ожидает оплаты', className: 'text-bg-warning' },
      processStep: 3,
    },
    paid: {
      label: 'Оплата получена',
      badgeClass: 'text-bg-success',
      icon: 'check-circle',
      track: 'Оплата',
      trackIcon: 'credit-card',
      headline: () => 'Заказ готовится к отгрузке',
      summary: buildPaidSummary,
      action: buildPaidAction,
      processBadge: { label: 'Готовим к отгрузке', className: 'text-bg-primary' },
      paymentBadge: { label: 'Оплачено', className: 'text-bg-success' },
      processStep: 3,
    },
  };

  const PROCESS_STEPS = [
    { key: 'received', title: 'Заявка получена' },
    { key: 'selection', title: 'Подбор товаров' },
    { key: 'offer', title: 'Предложение готово' },
    { key: 'shipment', title: 'Отгрузка' },
  ];

  const PAYMENT_STEPS = [
    { key: 'not_issued', title: 'Счёт выставлен' },
    { key: 'awaiting_payment', title: 'Ожидает оплаты' },
    { key: 'paid', title: 'Оплачено' },
  ];

  /* ---------- Позиции заявки: таблица и карточки ---------- */

  function buildMatchFlow(item) {
    const isMatched = item.status === 'matched';
    const flow = createEl('div', { className: 'match-flow' });

    const source = createEl('div', { className: 'match-node' });
    source.append(createEl('span', { className: 'match-label', text: 'Ваша позиция' }));
    source.append(createEl('span', { className: 'match-name match-client', text: item.clientName }));

    const arrow = createEl('div', { className: 'match-arrow', attrs: { 'aria-hidden': 'true' } });
    arrow.append(createIcon('arrow-right'));

    flow.append(source, arrow);

    if (isMatched) {
      const supplier = createEl('div', { className: 'match-node match-node--supplier' });
      supplier.append(createEl('span', { className: 'match-label', text: 'Предложение поставщика' }));
      supplier.append(createEl('span', { className: 'match-name match-supplier', text: item.supplierName || 'Наименование не указано' }));
      if (item.supplierSku) {
        supplier.append(createEl('span', { className: 'match-sku', text: `Артикул: ${item.supplierSku}` }));
      }
      flow.append(supplier);
    } else {
      const pending = createEl('div', { className: 'match-node match-node--pending' });
      pending.append(createEl('span', { className: 'match-label', text: 'Предложение поставщика' }));

      const badge = createEl('span', { className: 'badge rounded-pill text-bg-warning align-self-start' });
      badge.append(createIcon('hourglass-split', 'me-1'), document.createTextNode('Ожидает подбора'));
      pending.append(badge);

      pending.append(createEl('span', {
        className: 'match-note',
        text: 'Поставщик ещё не выбран. Цена и срок появятся после подбора.',
      }));
      flow.append(pending);
    }

    return flow;
  }

  function buildTableRow(item) {
    const isMatched = item.status === 'matched';
    const row = createEl('tr', { className: `position-row${isMatched ? '' : ' position-row--pending'}` });

    row.append(createEl('th', {
      className: 'text-center text-body-secondary fw-semibold',
      text: String(item.id),
      attrs: { scope: 'row' },
    }));

    const matchCell = createEl('td');
    matchCell.append(buildMatchFlow(item));
    row.append(matchCell);

    const qtyCell = createEl('td', { className: 'text-end text-nowrap' });
    qtyCell.append(createEl('span', { className: 'fw-semibold', text: String(item.quantity) }), document.createTextNode(` ${item.unit}`));
    row.append(qtyCell);

    const priceCell = createEl('td', { className: 'text-end text-nowrap' });
    if (isMatched) {
      priceCell.textContent = formatMoney(item.unitPriceKopecks);
    } else {
      priceCell.append(
        createEl('span', { className: 'text-body-secondary', text: '—' }),
        createEl('span', { className: 'visually-hidden', text: ' цена не рассчитана' })
      );
    }
    row.append(priceCell);

    const sumCell = createEl('td', { className: 'text-end' });
    if (isMatched) {
      sumCell.append(createEl('span', { className: 'fw-semibold text-nowrap', text: formatMoney(item.lineTotalKopecks) }));
    } else {
      const badge = createEl('span', { className: 'badge rounded-pill text-bg-warning text-wrap text-start' });
      badge.append(createIcon('hourglass-split', 'me-1'), document.createTextNode('Ожидает подбора'));
      sumCell.append(badge);
    }
    row.append(sumCell);

    const etaCell = createEl('td', { className: 'small' });
    if (isMatched && item.shippingEta) {
      etaCell.textContent = item.shippingEta;
    } else {
      etaCell.append(createEl('span', { className: 'text-body-secondary', text: 'После подбора' }));
    }
    row.append(etaCell);

    return row;
  }

  function buildMetric(label, value, valueClass = '') {
    const box = createEl('div', { className: 'metric-box h-100' });
    box.append(createEl('div', { className: 'metric-label', text: label }));

    const valueNode = createEl('div', { className: `metric-value${valueClass ? ` ${valueClass}` : ''}` });
    if (value instanceof Node) {
      valueNode.append(value);
    } else {
      valueNode.textContent = value;
    }
    box.append(valueNode);

    return box;
  }

  function buildItemCard(item) {
    const isMatched = item.status === 'matched';
    const col = createEl('div', { className: 'col' });
    const titleId = `item-card-title-${item.id}`;
    const card = createEl('article', {
      className: `card h-100 position-card${isMatched ? '' : ' position-card--pending'}`,
      attrs: { 'aria-labelledby': titleId },
    });
    const body = createEl('div', { className: 'card-body d-flex flex-column' });

    const header = createEl('div', { className: 'd-flex flex-wrap justify-content-between align-items-center gap-2 mb-3' });
    header.append(createEl('h3', { className: 'h6 mb-0', text: `Позиция № ${item.id}`, attrs: { id: titleId } }));

    const badge = createEl('span', {
      className: isMatched
        ? 'badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle'
        : 'badge rounded-pill text-bg-warning',
    });
    badge.append(
      createIcon(isMatched ? 'check2' : 'hourglass-split', 'me-1'),
      document.createTextNode(isMatched ? 'Подобрано' : 'Ожидает подбора')
    );
    header.append(badge);
    body.append(header);

    body.append(buildMatchFlow(item));

    let priceValue = '—';
    if (isMatched) {
      priceValue = formatMoney(item.unitPriceKopecks);
    } else {
      const priceFragment = document.createDocumentFragment();
      priceFragment.append(
        createEl('span', { text: '—' }),
        createEl('span', { className: 'visually-hidden', text: ' не рассчитана' })
      );
      priceValue = priceFragment;
    }

    const metricsRow = createEl('div', { className: 'row g-2 mt-3' });
    const qtyCol = createEl('div', { className: 'col-4' });
    qtyCol.append(buildMetric('Кол-во', `${item.quantity} ${item.unit}`));
    const priceCol = createEl('div', { className: 'col-4' });
    priceCol.append(buildMetric('Цена', priceValue));
    const sumCol = createEl('div', { className: 'col-4' });
    sumCol.append(buildMetric(
      'Сумма',
      isMatched ? formatMoney(item.lineTotalKopecks) : 'Ожидает подбора',
      isMatched ? '' : 'text-warning-emphasis'
    ));
    metricsRow.append(qtyCol, priceCol, sumCol);
    body.append(metricsRow);

    const eta = createEl('div', { className: 'd-flex align-items-start gap-2 small mt-3 pt-3 border-top position-eta' });
    eta.append(createIcon('truck', 'text-primary flex-shrink-0 mt-1'));
    const etaText = createEl('span');
    etaText.append(
      createEl('span', { className: 'text-body-secondary', text: 'Отгрузка: ' }),
      document.createTextNode(isMatched && item.shippingEta ? item.shippingEta : 'после подбора')
    );
    eta.append(etaText);
    body.append(eta);

    if (!isMatched) {
      body.append(createEl('p', {
        className: 'small text-warning-emphasis mt-3 mb-0',
        text: 'Позиция не входит в предварительный итог и не является бесплатной.',
      }));
    }

    card.append(body);
    col.append(card);
    return col;
  }

  function renderItems(order) {
    const tbody = document.getElementById('positions-table-body');
    const cards = document.getElementById('positions-cards');

    if (tbody) {
      tbody.replaceChildren(...order.items.map(buildTableRow));
    }
    if (cards) {
      cards.replaceChildren(...order.items.map(buildItemCard));
    }
  }

  /* ---------- Рендер статуса и действия ---------- */

  function buildActionLink(config, invoice) {
    if (config.type === 'modal') {
      const button = createEl('button', {
        className: `btn ${config.className}`,
        attrs: {
          type: 'button',
          'data-bs-toggle': 'modal',
          'data-bs-target': '#paymentHelpModal',
          'aria-haspopup': 'dialog',
        },
      });
      button.append(createIcon(config.icon, 'me-2'), document.createTextNode(config.label));
      return button;
    }

    if (config.type === 'open') {
      const button = createEl('button', {
        className: `btn ${config.className}`,
        attrs: {
          type: 'button',
          'data-open-invoice': '',
        },
      });
      button.append(createIcon(config.icon, 'me-2'), document.createTextNode(config.label));
      return button;
    }

    const anchor = createEl('a', {
      className: `btn ${config.className}`,
      attrs: { href: config.href || '#items' },
    });
    anchor.append(createIcon(config.icon, 'me-2'), document.createTextNode(config.label));
    return anchor;
  }

  function renderStatus(ctx) {
    const { state, invoice } = ctx;
    const meta = STATUS_META[state];
    const headline = meta.headline(ctx);
    const summary = meta.summary(ctx);

    const badge = document.getElementById('status-badge');
    if (badge) {
      badge.className = `badge rounded-pill fs-6 d-inline-flex align-items-center ${meta.badgeClass}`;
      badge.replaceChildren(createIcon(meta.icon, 'me-2'), document.createTextNode(meta.label));
    }

    const track = document.getElementById('status-track');
    if (track) {
      track.replaceChildren(createIcon(meta.trackIcon, 'me-1'), document.createTextNode(meta.track));
    }

    setText('status-headline', headline);
    setText('status-summary', summary);

    const actionContainer = document.getElementById('status-action');
    if (!actionContainer) {
      return;
    }

    const action = meta.action(ctx);
    const alert = createEl('div', {
      className: `alert alert-${action.variant} d-flex gap-3 align-items-start mb-0`,
    });
    alert.append(createIcon(action.icon, 'fs-4 flex-shrink-0'));

    const body = createEl('div', { className: 'flex-grow-1' });
    body.append(createEl('p', { className: 'fw-semibold mb-1', text: action.title }));
    body.append(createEl('p', { className: 'small mb-3', text: action.text }));

    const links = createEl('div', { className: 'd-flex flex-wrap gap-2' });
    action.links.forEach((link) => links.append(buildActionLink(link, invoice)));
    body.append(links);

    alert.append(body);
    actionContainer.replaceChildren(alert);
  }

  /* ---------- Рендер треков обработки и оплаты ---------- */

  function getProcessStepState(index, state) {
    const currentIndex = STATUS_META[state].processStep;

    if (state === 'awaiting_payment') {
      return index < currentIndex ? 'done' : 'upcoming';
    }
    if (index < currentIndex) {
      return 'done';
    }
    if (index === currentIndex) {
      return 'current';
    }
    return 'upcoming';
  }

  function getProcessStepHint(index, ctx) {
    const { state, metrics } = ctx;

    if (index === 1) {
      if (metrics.matchedCount === 0) {
        return `Пока ни одна из ${formatPositionGenitive(metrics.totalCount)} не оценена`;
      }
      if (metrics.pendingCount === 0) {
        return `${metrics.matchedCount} из ${metrics.totalCount} позиций · все оценены`;
      }
      const pendingPhrase = metrics.pendingCount === 1
        ? 'одна ожидает подбора'
        : `${formatPositionCount(metrics.pendingCount)} ${metrics.pendingCount === 1 ? 'ожидает' : 'ожидают'} подбора`;
      return `${metrics.matchedCount} из ${metrics.totalCount} позиций · ${pendingPhrase}`;
    }
    if (index === 2) {
      if (state === 'offer_ready') {
        return 'Счёт ещё не выставлен';
      }
      if (state === 'new' || state === 'processing') {
        return 'Следующий шаг после подбора';
      }
      return '';
    }
    if (index === 3) {
      return state === 'paid' ? 'Сроки отгрузки указаны в позициях' : 'Начнётся после оплаты счёта';
    }
    return '';
  }

  function getPaymentStepState(index, state, ctx) {
    if (state === 'paid') {
      return 'done';
    }
    if (state === 'awaiting_payment') {
      if (ctx.metrics.matchedCount === 0) {
        return index === 0 ? 'current' : 'upcoming';
      }
      if (index === 0) {
        return 'done';
      }
      return index === 1 ? 'current' : 'upcoming';
    }
    return 'upcoming';
  }

  function getPaymentStepHint(index, state, ctx) {
    const { metrics, invoice } = ctx;

    if (index === 0) {
      if (state === 'offer_ready') {
        return 'Следующий шаг — выставить счёт';
      }
      if (state === 'new' || state === 'processing') {
        return 'Появится после готовности предложения';
      }
      if (metrics.matchedCount === 0) {
        return 'Счёт не сформирован: нет оценённых позиций';
      }
      return `Счёт ${invoice.number} сформирован`;
    }
    if (index === 1) {
      if (state === 'awaiting_payment') {
        if (metrics.matchedCount === 0) {
          return 'Счёт ещё не сформирован';
        }
        return 'Нужно ваше действие: скачать и оплатить счёт';
      }
      if (state === 'paid') {
        return metrics.matchedCount > 0 ? 'Оплата по счёту поступила' : 'Оплата отмечена';
      }
      return 'После выставления счёта';
    }
    if (index === 2) {
      return state === 'paid' ? 'Заказ готовится к отгрузке' : 'После поступления оплаты';
    }
    return '';
  }

  function renderStepList(listId, modifierClass, steps, state, ctx, getStepState, getStepHint) {
    const list = document.getElementById(listId);
    if (!list) {
      return;
    }

    list.className = `status-steps list-unstyled mb-0 ${modifierClass}`;

    const items = steps.map((step, index) => {
      const stepState = getStepState(index, state, ctx);
      const item = createEl('li', { className: `status-step is-${stepState}` });
      if (stepState === 'current') {
        item.setAttribute('aria-current', 'step');
      }

      const marker = createEl('span', { className: 'status-step-marker', attrs: { 'aria-hidden': 'true' } });
      if (stepState === 'done') {
        marker.append(createIcon('check-lg'));
      } else {
        marker.textContent = String(index + 1);
      }

      const content = createEl('div', { className: 'status-step-content' });
      const title = createEl('div', { className: 'status-step-title', text: step.title });
      const stateLabel = stepState === 'done'
        ? 'выполнено'
        : (stepState === 'current' ? 'текущий этап' : 'впереди');
      title.append(createEl('span', { className: 'visually-hidden', text: ` — ${stateLabel}` }));
      content.append(title);

      const hint = getStepHint(index, state, ctx);
      if (hint) {
        content.append(createEl('div', { className: 'status-step-hint small', text: hint }));
      }

      item.append(marker, content);
      return item;
    });

    list.replaceChildren(...items);
  }

  function renderTrackBadge(id, config) {
    const badge = document.getElementById(id);
    if (!badge) {
      return;
    }
    badge.className = `badge rounded-pill ${config.className}`;
    badge.textContent = config.label;
  }

  function renderProgress(ctx) {
    const meta = STATUS_META[ctx.state];

    renderTrackBadge('processing-badge', meta.processBadge);
    renderTrackBadge('payment-badge', meta.paymentBadge);
    renderStepList(
      'processing-steps',
      'status-steps--processing',
      PROCESS_STEPS,
      ctx.state,
      ctx,
      getProcessStepState,
      (index, currentState, currentCtx) => getProcessStepHint(index, currentCtx)
    );
    renderStepList(
      'payment-steps',
      'status-steps--payment',
      PAYMENT_STEPS,
      ctx.state,
      ctx,
      getPaymentStepState,
      getPaymentStepHint
    );
  }

  /* ---------- Шапка заявки, итоги, пояснения и FAQ ---------- */

  function joinWithAnd(parts) {
    if (parts.length <= 1) {
      return parts.join('');
    }
    if (parts.length === 2) {
      return `${parts[0]} и ${parts[1]}`;
    }
    return `${parts.slice(0, -1).join(', ')} и ${parts[parts.length - 1]}`;
  }

  function describePendingItem(item) {
    return `№${item.id} «${item.clientName}» (${item.quantity} ${item.unit})`;
  }

  function fillOrderHeader(order) {
    const payer = order.payer || baseOrder.payer;
    const seller = order.seller || baseOrder.seller;

    setText('order-number', order.number);
    setText('order-date', `от ${formatOrderDate(order.createdAt)}`);
    setText('nav-payer-name', payer.name);
    setText('hero-payer-name', payer.name);
    setText('payer-name', payer.name);
    setText('payer-inn', payer.inn);
    setText('payer-kpp', payer.kpp);
    setText('payer-ogrn', payer.ogrn);
    setText('payer-address', payer.address);
    setText('payer-phone', payer.phone);
    setText('payer-email', payer.email);

    if (seller) {
      setText('seller-name', seller.name);
      setText('seller-inn', seller.inn);
      setText('seller-kpp', seller.kpp);
      setText('seller-ogrn', seller.ogrn);
      setText('seller-address', seller.address);
      setText('seller-phone', seller.phone);
      setText('seller-email', seller.email);
      setText('seller-bank', seller.bankName);
      setText('seller-bik', seller.bik);
      setText('seller-account', seller.checkingAccount);
      setText('seller-corr-account', seller.corrAccount);

      setText('modal-seller-name', seller.name);
      setText('modal-seller-inn', seller.inn);
      setText('modal-seller-kpp', seller.kpp);
      setText('modal-seller-bank', seller.bankName);
      setText('modal-seller-bik', seller.bik);
      setText('modal-seller-account', seller.checkingAccount);
      setText('modal-seller-corr-account', seller.corrAccount);
    }

    const commentRow = document.getElementById('order-comment-row');
    const comment = order.comment || '';
    if (commentRow) {
      commentRow.classList.toggle('d-none', !comment);
    }
    setText('order-comment', comment);

    const deleteButton = document.getElementById('delete-order-btn');
    if (deleteButton) {
      const isCustom = Boolean(order.isCustom);
      deleteButton.classList.toggle('d-none', !isCustom);
      deleteButton.classList.toggle('d-inline-flex', isCustom);
    }
  }

  function setTotalBadge(id, pendingCount, hasMatched) {
    const badge = document.getElementById(id);
    if (!badge) {
      return;
    }
    const tone = pendingCount > 0 ? 'text-bg-warning' : 'text-bg-success';
    badge.className = `badge rounded-pill ${tone}${hasMatched ? '' : ' d-none'}`;
    badge.replaceChildren(
      createIcon(pendingCount > 0 ? 'exclamation-circle' : 'check-circle', 'me-1'),
      document.createTextNode(pendingCount > 0 ? 'Предварительный итог' : 'Все позиции оценены')
    );
  }

  function buildTotalSummary(ctx) {
    const { order, metrics } = ctx;
    const pendingItems = getPendingItems(order);

    if (metrics.matchedCount === 0) {
      /* Подробное пояснение о позициях ожидает подбора выводится один раз — в блоке под итогом. */
      return '';
    }

    const unitsText = formatUnitsBreakdown(getMatchedItems(order));
    if (metrics.pendingCount === 0) {
      if (metrics.matchedCount === 1) {
        return `В итог вошла единственная позиция (${unitsText}). Все позиции оценены.`;
      }
      return `В итог вошли все ${formatPositionCount(metrics.matchedCount)} (${unitsText}). Все позиции оценены.`;
    }

    const refs = formatNumberList(pendingItems.map((item) => item.id));
    const pendingTail = pendingItems.length === 1
      ? `Позиция ${refs} в сумму не включена.`
      : `Позиции ${refs} в сумму не включены.`;
    return `В итог вошли ${formatPositionCount(metrics.matchedCount)} (${unitsText}) из ${metrics.totalCount}. ${pendingTail}`;
  }

  function buildPreliminaryNote(ctx) {
    const { order, metrics } = ctx;
    const pendingItems = getPendingItems(order);
    const totalFormatted = formatMoney(metrics.totalKopecks);

    if (metrics.pendingCount === 0) {
      if (metrics.totalCount === 1) {
        return `Единственная позиция подобрана и включена в итог ${totalFormatted}.`;
      }
      return `Все ${formatPositionCount(metrics.totalCount)} подобраны и включены в итог ${totalFormatted}.`;
    }

    if (metrics.matchedCount === 0) {
      const parts = pendingItems.map(describePendingItem);
      const isSingle = pendingItems.length === 1;
      const subject = isSingle ? `Позиция ${parts[0]} ожидает` : `Позиции ${joinWithAnd(parts)} ожидают`;
      const pronoun = isSingle ? 'Она не является бесплатной и пока не входит' : 'Они не являются бесплатными и пока не входят';
      const next = isSingle
        ? 'Когда поставщик предложит товар, цена, срок отгрузки и итог будут рассчитаны.'
        : 'Когда поставщики предложат товары, цены, сроки и итог будут рассчитаны.';
      return `${subject} подбора. ${pronoun} в итог. ${next}`;
    }

    if (pendingItems.length === 1) {
      const pending = pendingItems[0];
      return `Позиция №${pending.id} «${pending.clientName}» (${pending.quantity} ${pending.unit}) ожидает подбора. Она не является бесплатной и не входит в ${totalFormatted}. Когда поставщик предложит товар, цена, срок отгрузки и итог будут пересчитаны.`;
    }

    const refs = formatNumberList(pendingItems.map((item) => item.id));
    return `Позиции ${refs} ожидают подбора. Они не являются бесплатными и не входят в ${totalFormatted}. Когда поставщики предложат товары, цены, сроки и итог будут пересчитаны.`;
  }

  function fillTotals(ctx) {
    const { order, metrics } = ctx;
    const hasMatched = metrics.matchedCount > 0;
    const pending = metrics.pendingCount;
    const totalText = hasMatched ? formatMoney(metrics.totalKopecks) : 'Уточняется';
    const totalLabel = hasMatched ? 'Итог по оценённым позициям' : 'Итог заявки';

    setText('hero-total-label', totalLabel);
    setText('grand-total-label', totalLabel);
    setText('hero-total', totalText);
    setText('grand-total', totalText);

    ['hero-total', 'grand-total'].forEach((id) => {
      const node = document.getElementById(id);
      if (node) {
        node.classList.toggle('total-value--empty', !hasMatched);
      }
    });

    setTotalBadge('hero-total-badge', pending, hasMatched);
    setTotalBadge('grand-total-badge', pending, hasMatched);

    /* Для заявки без оценённых позиций подробное пояснение выводится один раз — под итогом. */
    const heroBreakdown = document.getElementById('hero-breakdown');
    if (heroBreakdown) {
      heroBreakdown.classList.toggle('d-none', !hasMatched);
    }

    setText('hero-matched-count', String(metrics.matchedCount));
    setText('hero-total-count', String(metrics.totalCount));
    setText('hero-matched-suffix', metrics.matchedCount === 1 ? 'позиций оценена' : 'позиций оценены');

    const matchedIcon = document.getElementById('hero-matched-icon');
    if (matchedIcon) {
      matchedIcon.className = `bi bi-check2-circle flex-shrink-0 mt-1 ${hasMatched ? 'text-success-emphasis' : 'text-body-secondary'}`;
    }

    const pendingRow = document.getElementById('hero-pending-row');
    if (pendingRow) {
      pendingRow.classList.toggle('d-none', pending === 0);
    }
    setText('hero-pending-label', formatPositionCount(pending));
    setText('hero-pending-text', pending === 1 ? 'ожидает подбора и не входит в сумму' : 'ожидают подбора и не входят в сумму');

    setText('matched-count', String(metrics.matchedCount));
    setText('total-count', String(metrics.totalCount));

    const percent = metrics.totalCount > 0
      ? Math.round((metrics.matchedCount / metrics.totalCount) * 100)
      : 0;
    setText('matched-percent', `${percent}%`);

    const progress = document.getElementById('positions-progress');
    if (progress) {
      progress.setAttribute('aria-valuenow', String(percent));
      progress.setAttribute('aria-valuetext', `Подобрано ${metrics.matchedCount} из ${metrics.totalCount} позиций`);
    }

    const progressBar = document.getElementById('positions-progress-bar');
    if (progressBar) {
      progressBar.style.width = `${percent}%`;
    }

    const pendingNoteRow = document.getElementById('pending-note-row');
    if (pendingNoteRow) {
      pendingNoteRow.classList.toggle('d-none', pending === 0);
    }
    if (pending > 0) {
      setText(
        'pending-count',
        `${formatPositionCount(pending)} ${pending === 1 ? 'ожидает' : 'ожидают'} подбора`
      );
    }

    const summaryText = buildTotalSummary(ctx);
    const summaryNode = document.getElementById('total-summary-text');
    if (summaryNode) {
      summaryNode.textContent = summaryText;
      summaryNode.classList.toggle('d-none', !summaryText);
    }

    const alert = document.getElementById('preliminary-alert');
    if (alert) {
      alert.className = `alert ${pending > 0 ? 'alert-warning' : 'alert-success'} d-flex gap-3 mb-0`;
    }
    const alertIcon = document.getElementById('preliminary-icon');
    if (alertIcon) {
      alertIcon.className = `bi ${pending > 0 ? 'bi-info-circle-fill' : 'bi-check-circle-fill'} fs-5 flex-shrink-0`;
    }
    setText('preliminary-title', pending > 0 ? (hasMatched ? 'Итог может измениться' : 'Итог пока не рассчитан') : 'Все позиции оценены');
    setText('preliminary-note', buildPreliminaryNote(ctx));

    const caption = document.getElementById('positions-caption');
    if (caption) {
      caption.textContent = `Позиции заявки № ${order.number}: исходное наименование, предложение поставщика, количество, цена, сумма и срок отгрузки`;
    }
  }

  function buildFaqShippingAnswer(ctx) {
    const { metrics } = ctx;

    if (metrics.matchedCount === 0) {
      return 'Сроки начнут отсчитываться после подбора и оплаты счёта. Пока цены и сроки не рассчитаны.';
    }
    if (metrics.pendingCount === 0) {
      return 'Сроки начинают отсчитываться после оплаты счёта. Для каждой подобранной позиции срок указан в составе заявки.';
    }
    return 'Сроки начинаются после оплаты счёта. Для подобранных позиций срок указан в составе заявки, а позиции, ожидающие подбора, получат срок после подбора.';
  }

  function fillFaq(ctx) {
    setText('faq-shipping-answer', buildFaqShippingAnswer(ctx));
  }

  /* ---------- Карточка счёта и модальное окно оплаты ---------- */

  function buildInvoiceSummaryRow(label, value) {
    const row = createEl('div', { className: 'd-flex justify-content-between gap-3' });
    row.append(
      createEl('dt', { className: 'fw-normal text-body-secondary', text: label }),
      createEl('dd', { className: 'fw-semibold text-end mb-0', text: value })
    );
    return row;
  }

  function buildInvoiceFoot(ctx) {
    const { order, metrics } = ctx;
    const pendingItems = getPendingItems(order);

    let text = metrics.matchedCount === 1
      ? 'В счёт включена 1 подобранная позиция.'
      : `В счёт включены ${formatMatchedPhrase(metrics.matchedCount)}.`;

    if (pendingItems.length === 1) {
      text += ` Позиция №${pendingItems[0].id} ожидает подбора и в счёт не входит.`;
    } else if (pendingItems.length > 1) {
      const refs = formatNumberList(pendingItems.map((item) => item.id));
      text += ` Позиции ${refs} ожидают подбора и в счёт не входят.`;
    } else {
      text += ' Все позиции заявки включены в счёт.';
    }

    return text;
  }

  function renderInvoiceCard(ctx) {
    const { state, metrics, invoice } = ctx;
    const meta = STATUS_META[state];
    const badge = document.getElementById('invoice-badge');
    const body = document.getElementById('invoice-card-body');

    if (!badge || !body) {
      return;
    }

    body.replaceChildren();

    if (!invoice.available) {
      const isBlockedByMissingPrices = invoice.invoiceState;
      badge.className = 'badge rounded-pill text-bg-secondary';
      badge.textContent = isBlockedByMissingPrices ? 'Не сформирован' : meta.invoiceBadge;

      const empty = createEl('div', { className: 'text-center my-auto py-3' });
      const iconBox = createEl('div', { className: 'icon-tile mx-auto mb-3' });
      iconBox.append(createIcon(isBlockedByMissingPrices ? 'file-earmark-x' : meta.invoiceIcon, 'fs-3'));
      empty.append(iconBox);
      empty.append(createEl('h3', {
        className: 'h5 mb-2',
        text: isBlockedByMissingPrices ? 'Счёт пока не сформирован' : meta.invoiceTitle,
      }));
      empty.append(createEl('p', {
        className: 'small text-body-secondary mb-0',
        text: isBlockedByMissingPrices
          ? 'В заявке нет оценённых позиций, поэтому счёт ещё не выставлен. Он появится здесь после подбора.'
          : meta.invoiceText,
      }));
      body.append(empty);
      return;
    }

    const isPaid = invoice.isPaid;
    badge.className = `badge rounded-pill ${isPaid ? 'text-bg-success' : 'text-bg-warning'}`;
    badge.textContent = isPaid ? 'Оплачено' : 'Ожидает оплаты';

    const top = createEl('div', { className: 'd-flex align-items-start justify-content-between gap-3 mb-3' });
    const titleBlock = createEl('div');
    titleBlock.append(
      createEl('div', {
        className: 'small text-uppercase fw-semibold text-body-secondary letter-spacing mb-1',
        text: 'Счёт на оплату',
      }),
      createEl('div', { className: 'h4 mb-0', text: invoice.number })
    );
    const iconBox = createEl('div', { className: 'icon-tile icon-tile--sm flex-shrink-0' });
    iconBox.append(createIcon('receipt', 'fs-5'));
    top.append(titleBlock, iconBox);
    body.append(top);

    const info = createEl('div', {
      className: `alert ${isPaid ? 'alert-success' : 'alert-warning'} d-flex gap-2 small py-2 px-3 mb-3`,
    });
    info.append(createIcon(isPaid ? 'check-circle-fill' : 'exclamation-triangle-fill', 'flex-shrink-0 mt-1'));
    const infoText = isPaid
      ? 'Оплата по счёту получена. Заказ готовится к отгрузке.'
      : 'Счёт выставлен. Чтобы перейти к отгрузке, его нужно оплатить.';
    info.append(createEl('div', { text: infoText }));
    body.append(info);

    const pendingItems = getPendingItems(ctx.order);
    let excludedText = 'Все позиции включены';
    if (pendingItems.length === 1) {
      excludedText = `Позиция №${pendingItems[0].id}`;
    } else if (pendingItems.length > 1) {
      excludedText = `Позиции ${formatNumberList(pendingItems.map((item) => item.id))}`;
    }

    const summary = createEl('dl', { className: 'd-grid gap-2 small mb-3' });
    summary.append(
      buildInvoiceSummaryRow('Сумма по счёту', formatMoney(metrics.totalKopecks)),
      buildInvoiceSummaryRow('В счёте', `${formatPositionCount(metrics.matchedCount)} из ${metrics.totalCount}`),
      buildInvoiceSummaryRow('Не включено', excludedText)
    );
    body.append(summary);

    const openLink = createEl('button', {
      className: `btn ${isPaid ? 'btn-outline-primary' : 'btn-primary'} w-100`,
      attrs: {
        type: 'button',
        'data-open-invoice': '',
      },
    });
    openLink.append(
      createIcon('box-arrow-up-right', 'me-2'),
      document.createTextNode('Открыть счёт')
    );
    body.append(openLink);

    if (!isPaid) {
      const help = createEl('button', {
        className: 'btn btn-outline-secondary w-100 mt-2',
        attrs: {
          type: 'button',
          'data-bs-toggle': 'modal',
          'data-bs-target': '#paymentHelpModal',
          'aria-haspopup': 'dialog',
        },
      });
      help.append(createIcon('question-circle', 'me-2'), document.createTextNode('Как оплатить?'));
      body.append(help);
    }

    const footText = buildInvoiceFoot(ctx);
    body.append(createEl('p', {
      className: 'small text-body-secondary mt-auto pt-3 mb-0',
      text: footText,
    }));
  }

  function renderPaymentHelp(ctx) {
    const { metrics, invoice } = ctx;
    const pendingItems = getPendingItems(ctx.order);

    setText('modal-invoice-number', invoice.number);
    setText('modal-step-download', 'Откройте счёт');

    if (metrics.matchedCount > 0) {
      const verb = metrics.matchedCount === 1 ? 'включена' : 'включены';
      setText('modal-included-note', `в счёт ${verb} ${formatMatchedPhrase(metrics.matchedCount)}`);
    } else {
      setText('modal-included-note', 'в счёт пока не включено ни одной позиции');
    }

    if (pendingItems.length === 1) {
      const pending = pendingItems[0];
      setText(
        'modal-pending-note',
        `Позиция №${pending.id} «${pending.clientName}» (${pending.quantity} ${pending.unit}) ожидает подбора и в счёт не включена.`
      );
    } else if (pendingItems.length > 1) {
      const refs = formatNumberList(pendingItems.map((item) => item.id));
      setText('modal-pending-note', `Позиции ${refs} ожидают подбора и в счёт не включены.`);
    } else {
      setText('modal-pending-note', 'Все позиции заявки включены в счёт.');
    }

    const openButton = document.getElementById('modal-download-invoice');
    if (openButton) {
      openButton.classList.toggle('d-none', !invoice.available);
    }
  }

  function closeOpenModal(id) {
    const modalEl = document.getElementById(id);
    if (!modalEl || !modalEl.classList.contains('show')) {
      return;
    }
    if (window.bootstrap && window.bootstrap.Modal) {
      const modal = window.bootstrap.Modal.getInstance(modalEl);
      if (modal) {
        modal.hide();
      }
    }
  }

  function updateMatchButton() {
    const button = document.getElementById('match-products-btn');
    if (!button) {
      return;
    }
    const isProcessing = currentState === 'processing' && Boolean(currentOrder);
    button.classList.toggle('d-none', !isProcessing);
    button.classList.toggle('d-inline-flex', isProcessing);
    if (isProcessing) {
      const pending = calculateMetrics(currentOrder.items).pendingCount;
      button.title = pending > 0
        ? `Подобрать товары: ${formatPositionCount(pending)} ${pluralize(pending, 'ожидает', 'ожидают', 'ожидают')} подбора`
        : 'Все позиции уже подобраны';
    }
  }

  function renderOrder(ctx) {
    const { order, state, invoice } = ctx;
    const meta = STATUS_META[state];

    fillOrderHeader(order);
    fillTotals(ctx);
    fillFaq(ctx);
    renderItems(order);
    renderStatus(ctx);
    renderProgress(ctx);
    renderInvoiceCard(ctx);
    renderPaymentHelp(ctx);

    document.title = `${meta.label} — Заявка № ${order.number}`;

    const select = document.getElementById('demo-state');
    if (select) {
      select.value = state;
    }
    updateMatchButton();

    if (state !== 'awaiting_payment' || !invoice.available) {
      closeOpenModal('paymentHelpModal');
    }
    if (state !== 'processing') {
      closeOpenModal('matchProductsModal');
    }
  }

  /* ---------- Список заявок ---------- */

  function buildOrderCard(order) {
    const isActive = Boolean(currentOrder && currentOrder.id === order.id);
    const state = isActive && currentState ? currentState : getSavedState(order);
    const meta = STATUS_META[state];
    const metrics = calculateMetrics(order.items);

    const button = createEl('button', {
      className: `order-card${isActive ? ' is-active' : ''}`,
      attrs: {
        type: 'button',
        'data-order-id': order.id,
        'aria-current': isActive ? 'true' : null,
      },
    });

    const top = createEl('span', { className: 'order-card-top' });
    top.append(createEl('span', { className: 'order-card-number', text: `№ ${order.number}` }));
    const badge = createEl('span', { className: `badge rounded-pill order-card-status ${meta.badgeClass}` });
    badge.append(createIcon(meta.icon, 'me-1'), document.createTextNode(meta.label));
    top.append(badge);

    const metaLine = createEl('span', { className: 'order-card-meta' });
    metaLine.append(document.createTextNode(`от ${formatOrderDate(order.createdAt)}`));
    if (order.isCustom) {
      metaLine.append(document.createTextNode(' · '));
      metaLine.append(createEl('span', { className: 'order-card-own', text: 'моя заявка' }));
    }

    const foot = createEl('span', { className: 'order-card-foot' });
    foot.append(createEl('span', { text: `Оценено ${metrics.matchedCount} из ${metrics.totalCount}` }));
    foot.append(createEl('span', {
      className: 'order-card-total',
      text: metrics.matchedCount > 0 ? formatMoney(metrics.totalKopecks) : 'Итог уточняется',
    }));

    button.append(top, metaLine, foot);
    return button;
  }

  function renderOrders() {
    const list = document.getElementById('orders-list');
    if (!list) {
      return;
    }
    const allOrders = getAllOrders();
    setText('orders-count', String(allOrders.length));
    list.replaceChildren(...allOrders.map(buildOrderCard));
  }

  /* Прокручиваем только сам список заявок, не страницу: активная карточка должна быть видна. */
  function ensureActiveCardVisible(behavior = 'smooth') {
    const list = document.getElementById('orders-list');
    const card = list ? list.querySelector('.order-card.is-active') : null;
    if (!list || !card) {
      return;
    }

    const listRect = list.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const gap = 12;
    let nextLeft = list.scrollLeft;
    let nextTop = list.scrollTop;

    if (list.scrollWidth > list.clientWidth + 1) {
      if (cardRect.left < listRect.left + gap) {
        nextLeft -= listRect.left + gap - cardRect.left;
      } else if (cardRect.right > listRect.right - gap) {
        nextLeft += cardRect.right - (listRect.right - gap);
      }
    }

    if (list.scrollHeight > list.clientHeight + 1) {
      if (cardRect.top < listRect.top + gap) {
        nextTop -= listRect.top + gap - cardRect.top;
      } else if (cardRect.bottom > listRect.bottom - gap) {
        nextTop += cardRect.bottom - (listRect.bottom - gap);
      }
    }

    if (nextLeft !== list.scrollLeft || nextTop !== list.scrollTop) {
      list.scrollTo({ left: nextLeft, top: nextTop, behavior });
    }
  }

  /* ---------- URL, история и переключение заявок ---------- */

  function getOrderFromUrl() {
    const raw = new URLSearchParams(window.location.search).get('order');
    if (!raw || raw === baseOrder.id) {
      return baseOrder;
    }
    return findOrder(raw) || baseOrder;
  }

  function getRawStateFromUrl() {
    const raw = new URLSearchParams(window.location.search).get('state');
    return isValidState(raw) ? raw : null;
  }

  function setUrl(order, state, mode) {
    const url = new URL(window.location.href);
    if (order.id === baseOrder.id) {
      url.searchParams.delete('order');
    } else {
      url.searchParams.set('order', order.id);
    }
    if (state === getDefaultState(order)) {
      url.searchParams.delete('state');
    } else {
      url.searchParams.set('state', state);
    }

    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const next = `${url.pathname}${url.search}${url.hash}`;
    const historyState = { orderId: order.id, state };

    if (mode === 'push') {
      window.history.pushState(historyState, '', url);
    } else if (mode === 'replace' && current !== next) {
      window.history.replaceState(historyState, '', url);
    }
  }

  function buildContext(order, state) {
    const metrics = calculateMetrics(order.items);
    return {
      order,
      state,
      metrics,
      invoice: getInvoiceInfo(order, state, metrics),
    };
  }

  function announceCurrent(ctx) {
    const meta = STATUS_META[ctx.state];
    const headline = meta.headline(ctx);
    const summary = meta.summary(ctx);
    const details = summary.startsWith(headline) ? summary : `${headline}. ${summary}`;
    setText(
      'status-announcer',
      `Заявка № ${ctx.order.number}. Статус: ${meta.label}. ${details}`
    );
  }

  function renderCurrent(options = {}) {
    const { announce = false, persist = false } = options;
    if (!currentOrder || !isValidState(currentState)) {
      return;
    }

    if (persist) {
      setSavedState(currentOrder, currentState);
    }

    const hadFocusInList = document.activeElement instanceof Element
      && Boolean(document.activeElement.closest('#orders-list'));

    const ctx = buildContext(currentOrder, currentState);
    renderOrder(ctx);
    renderOrders();

    /* После перерисовки карточек возвращаем фокус на активную карточку, если он был в списке. */
    if (hadFocusInList) {
      const list = document.getElementById('orders-list');
      const activeCard = list ? list.querySelector('.order-card.is-active') : null;
      const activeEl = document.activeElement;
      if (activeCard && !(activeEl instanceof Element && activeEl.closest('#orders-list'))) {
        activeCard.focus({ preventScroll: true });
      }
    }

    if (announce) {
      announceCurrent(ctx);
    }
  }

  function applyState(state, options = {}) {
    const { pushHistory = false, replaceHistory = false, announce = false, persist = false } = options;
    if (!currentOrder) {
      return;
    }
    currentState = isValidState(state) ? state : getDefaultState(currentOrder);
    renderCurrent({ announce, persist });

    if (pushHistory) {
      setUrl(currentOrder, currentState, 'push');
    } else if (replaceHistory) {
      setUrl(currentOrder, currentState, 'replace');
    }
  }

  function selectOrder(order, state, options = {}) {
    const {
      pushHistory = false,
      replaceHistory = false,
      announce = false,
      persist = false,
      scrollBehavior = 'smooth',
    } = options;
    if (!order) {
      return;
    }

    if (currentOrder && currentOrder.id !== order.id) {
      closeOpenModal('matchProductsModal');
    }

    currentOrder = order;
    currentState = isValidState(state) ? state : getDefaultState(order);
    renderCurrent({ announce, persist });

    if (pushHistory) {
      setUrl(order, currentState, 'push');
    } else if (replaceHistory) {
      setUrl(order, currentState, 'replace');
    }

    ensureActiveCardVisible(scrollBehavior);
  }

  function handlePopState() {
    const order = getOrderFromUrl();
    const state = getRawStateFromUrl() || getDefaultState(order);
    setUrl(order, state, 'replace');
    if (currentOrder && currentOrder.id === order.id && currentState === state) {
      return;
    }
    selectOrder(order, state, { announce: true, scrollBehavior: 'smooth' });
  }

  /* ---------- Новая заявка: строки, проверка полей и создание ---------- */

  function getOrderItemRows() {
    const container = document.getElementById('new-order-items');
    return container ? Array.from(container.querySelectorAll('.new-order-item')) : [];
  }

  function assignOrderItemIds(row) {
    orderItemUid += 1;
    const uid = orderItemUid;
    const name = row.querySelector('.order-item-name');
    const qty = row.querySelector('.order-item-qty');
    const unit = row.querySelector('.order-item-unit');
    const labels = row.querySelectorAll('.form-label');

    if (name) {
      name.id = `order-item-name-${uid}`;
      const feedback = name.parentElement.querySelector('.invalid-feedback');
      if (feedback) {
        feedback.id = `order-item-name-error-${uid}`;
        name.setAttribute('aria-describedby', feedback.id);
      }
      if (labels[0]) {
        labels[0].htmlFor = name.id;
      }
    }

    if (qty) {
      qty.id = `order-item-qty-${uid}`;
      const feedback = qty.parentElement.querySelector('.invalid-feedback');
      if (feedback) {
        feedback.id = `order-item-qty-error-${uid}`;
        qty.setAttribute('aria-describedby', feedback.id);
      }
      if (labels[1]) {
        labels[1].htmlFor = qty.id;
      }
    }

    if (unit) {
      unit.id = `order-item-unit-${uid}`;
      if (labels[2]) {
        labels[2].htmlFor = unit.id;
      }
    }
  }

  function updateOrderFormState() {
    const rows = getOrderItemRows();
    const count = rows.length;

    setText('new-order-summary', formatPositionCount(count));

    rows.forEach((row, index) => {
      const removeButton = row.querySelector('.order-item-remove');
      if (removeButton) {
        const onlyOne = count <= 1;
        removeButton.disabled = onlyOne;
        removeButton.title = onlyOne ? 'В заявке должна остаться хотя бы одна позиция' : 'Удалить позицию';
        removeButton.setAttribute('aria-label', onlyOne ? 'Нельзя удалить единственную позицию' : 'Удалить позицию');
      }

      const catalogToggle = row.querySelector('.order-item-catalog-toggle');
      if (catalogToggle) {
        catalogToggle.setAttribute('aria-label', `Выбрать позицию из справочника для строки ${index + 1}`);
      }
    });
  }

  function addOrderItemRow(focus = false) {
    const template = document.getElementById('new-order-item-template');
    const container = document.getElementById('new-order-items');
    if (!template || !container) {
      return null;
    }

    const fragment = template.content.cloneNode(true);
    const row = fragment.querySelector('.new-order-item');
    if (!row) {
      return null;
    }

    assignOrderItemIds(row);
    container.append(fragment);
    updateOrderFormState();

    if (focus) {
      const nameInput = row.querySelector('.order-item-name');
      if (nameInput) {
        nameInput.focus();
      }
    }

    return row;
  }

  /* ---------- Справочник позиций: выпадающий список с фильтрацией по вводу ---------- */

  const catalogMenu = document.getElementById('product-catalog-menu');
  const catalogState = {
    input: null,
    row: null,
    toggle: null,
    matches: [],
    optionNodes: [],
    activeIndex: -1,
    isOpen: false,
  };

  function normalizeCatalogText(value) {
    return String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  }

  function getCatalogMatches(query) {
    const normalized = normalizeCatalogText(query);
    if (!normalized) {
      return productCatalog;
    }
    const tokens = normalized.split(' ').filter(Boolean);
    return productCatalog.filter((entry) => {
      const haystack = normalizeCatalogText(entry.name);
      return tokens.every((token) => haystack.includes(token));
    });
  }

  function positionCatalogMenu() {
    if (!catalogState.isOpen || !catalogState.input || !catalogMenu) {
      return;
    }
    const field = catalogState.input.closest('.order-item-name-field');
    if (!field) {
      return;
    }

    const rect = field.getBoundingClientRect();
    const margin = 8;
    const width = Math.min(Math.max(rect.width, 240), window.innerWidth - margin * 2);
    const left = Math.min(Math.max(rect.left, margin), Math.max(margin, window.innerWidth - margin - width));
    const spaceBelow = window.innerHeight - rect.bottom - margin - 4;
    const spaceAbove = rect.top - margin - 4;
    let top;
    let maxHeight;

    if (spaceBelow < 160 && spaceAbove > spaceBelow) {
      maxHeight = Math.min(280, Math.max(120, spaceAbove));
      top = Math.max(margin, rect.top - 4 - maxHeight);
    } else {
      maxHeight = Math.min(280, Math.max(120, spaceBelow));
      top = rect.bottom + 4;
    }

    catalogMenu.style.left = `${left}px`;
    catalogMenu.style.top = `${top}px`;
    catalogMenu.style.width = `${width}px`;
    catalogMenu.style.maxHeight = `${maxHeight}px`;
  }

  function updateCatalogActive() {
    const input = catalogState.input;
    let activeId = '';

    catalogState.optionNodes.forEach((node, index) => {
      const isActive = index === catalogState.activeIndex;
      node.classList.toggle('is-active', isActive);
      node.setAttribute('aria-selected', isActive ? 'true' : 'false');
      if (isActive) {
        activeId = node.id;
      }
    });

    if (input) {
      if (activeId) {
        input.setAttribute('aria-activedescendant', activeId);
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    if (activeId && catalogMenu) {
      const activeNode = catalogState.optionNodes[catalogState.activeIndex];
      const nodeRect = activeNode.getBoundingClientRect();
      const menuRect = catalogMenu.getBoundingClientRect();
      if (nodeRect.top < menuRect.top) {
        catalogMenu.scrollTop -= menuRect.top - nodeRect.top;
      } else if (nodeRect.bottom > menuRect.bottom) {
        catalogMenu.scrollTop += nodeRect.bottom - menuRect.bottom;
      }
    }
  }

  function renderCatalogOptions() {
    if (!catalogMenu) {
      return;
    }
    const query = catalogState.input ? catalogState.input.value : '';
    const matches = getCatalogMatches(query);
    catalogState.matches = matches;
    catalogState.optionNodes = [];

    if (catalogState.activeIndex >= matches.length) {
      catalogState.activeIndex = -1;
    }

    if (matches.length === 0) {
      catalogMenu.replaceChildren(createEl('div', {
        className: 'catalog-empty',
        text: 'Ничего не найдено. Введите наименование вручную.',
        attrs: { role: 'status' },
      }));
      updateCatalogActive();
      return;
    }

    const uid = catalogState.input && catalogState.input.id ? catalogState.input.id : 'item';
    const options = matches.map((entry, index) => {
      const option = createEl('div', {
        className: 'catalog-option',
        attrs: {
          role: 'option',
          id: `catalog-option-${uid}-${index}`,
          'aria-selected': 'false',
          'data-catalog-index': index,
        },
      });
      option.append(
        createEl('span', { className: 'catalog-option-name', text: entry.name }),
        createEl('span', { className: 'catalog-option-unit', text: entry.unit })
      );
      return option;
    });

    catalogState.optionNodes = options;
    catalogMenu.replaceChildren(...options);
    updateCatalogActive();
  }

  function openCatalog(row, options = {}) {
    const { highlightFirst = false } = options;
    if (!catalogMenu || !row) {
      return;
    }
    const input = row.querySelector('.order-item-name');
    const toggle = row.querySelector('.order-item-catalog-toggle');
    if (!input) {
      return;
    }
    if (catalogState.isOpen && catalogState.input !== input) {
      closeCatalog(false);
    }

    catalogState.row = row;
    catalogState.input = input;
    catalogState.toggle = toggle;
    catalogState.activeIndex = highlightFirst ? 0 : -1;
    catalogState.isOpen = true;
    catalogMenu.classList.remove('d-none');
    renderCatalogOptions();
    positionCatalogMenu();
    input.setAttribute('aria-expanded', 'true');
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'true');
    }
  }

  function closeCatalog(restoreFocus = false) {
    const input = catalogState.input;
    const toggle = catalogState.toggle;
    if (catalogMenu) {
      catalogMenu.classList.add('d-none');
      catalogMenu.replaceChildren();
    }
    if (input) {
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
    }

    catalogState.input = null;
    catalogState.row = null;
    catalogState.toggle = null;
    catalogState.matches = [];
    catalogState.optionNodes = [];
    catalogState.activeIndex = -1;
    catalogState.isOpen = false;

    if (restoreFocus && input && input.isConnected) {
      input.focus();
    }
  }

  function moveCatalogActive(delta) {
    const count = catalogState.matches.length;
    if (!catalogState.isOpen || count === 0) {
      return;
    }
    let next = catalogState.activeIndex + delta;
    if (next < 0) {
      next = count - 1;
    } else if (next >= count) {
      next = 0;
    }
    catalogState.activeIndex = next;
    updateCatalogActive();
  }

  function selectCatalogOption(index) {
    const entry = catalogState.matches[index];
    const input = catalogState.input;
    const row = catalogState.row;
    if (!entry || !input || !row) {
      return;
    }

    input.value = entry.name;
    const unitSelect = row.querySelector('.order-item-unit');
    if (unitSelect && UNITS.includes(entry.unit)) {
      unitSelect.value = entry.unit;
    }
    validateOrderField(input);
    closeCatalog(true);

    if (!getOrderItemRows().some((itemRow) => itemRow.querySelector('.is-invalid'))) {
      setFormError('');
    }
  }

  function handleCatalogInput(input) {
    const row = input.closest('.new-order-item');
    if (!row) {
      return;
    }
    if (!catalogState.isOpen || catalogState.input !== input) {
      openCatalog(row, { highlightFirst: false });
    } else {
      catalogState.activeIndex = -1;
      renderCatalogOptions();
      positionCatalogMenu();
    }
  }

  function handleCatalogMenuClick(event) {
    if (!(event.target instanceof Element)) {
      return;
    }
    const option = event.target.closest('.catalog-option');
    if (!option) {
      return;
    }
    const index = Number(option.getAttribute('data-catalog-index'));
    if (Number.isInteger(index)) {
      selectCatalogOption(index);
    }
  }

  function handleCatalogOutsideClick(event) {
    if (!catalogState.isOpen || !(event.target instanceof Node)) {
      return;
    }
    if (catalogMenu && catalogMenu.contains(event.target)) {
      return;
    }
    if (catalogState.input && catalogState.input.contains(event.target)) {
      return;
    }
    if (catalogState.toggle && catalogState.toggle.contains(event.target)) {
      return;
    }
    closeCatalog(false);
  }

  function handleCatalogViewportChange(event) {
    if (!catalogState.isOpen) {
      return;
    }
    if (event && event.type === 'scroll' && event.target instanceof Node) {
      if (catalogMenu && catalogMenu.contains(event.target)) {
        return;
      }
    }
    positionCatalogMenu();
  }

  function setFormError(message) {
    const box = document.getElementById('new-order-error');
    if (!box) {
      return;
    }
    if (message) {
      box.textContent = message;
      box.classList.remove('d-none');
    } else {
      box.textContent = '';
      box.classList.add('d-none');
    }
  }

  function setFieldError(input, message) {
    if (!input) {
      return;
    }
    const feedback = input.parentElement ? input.parentElement.querySelector('.invalid-feedback') : null;
    input.classList.toggle('is-invalid', Boolean(message));
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    if (feedback && message) {
      feedback.textContent = message;
    }
  }

  function getItemNameError(input) {
    const value = input.value.trim();
    if (!value) {
      return 'Укажите наименование позиции.';
    }
    if (value.length > MAX_ITEM_NAME) {
      return `Сократите наименование до ${MAX_ITEM_NAME} символов.`;
    }
    return '';
  }

  function getItemQtyError(input) {
    const raw = input.value.trim();
    const value = Number(raw);
    if (!raw || !Number.isInteger(value) || value < 1 || value > MAX_QUANTITY) {
      return `Укажите целое количество от 1 до ${MAX_QUANTITY}.`;
    }
    return '';
  }

  function validateOrderField(input) {
    if (!input) {
      return '';
    }
    let message = '';
    if (input.classList.contains('order-item-name')) {
      message = getItemNameError(input);
    } else if (input.classList.contains('order-item-qty')) {
      message = getItemQtyError(input);
    }
    setFieldError(input, message);
    return message;
  }

  function validateOrderForm() {
    const rows = getOrderItemRows();
    if (rows.length === 0) {
      setFormError('Добавьте хотя бы одну позицию.');
      return false;
    }

    const errors = [];
    let firstInvalid = null;

    rows.forEach((row, index) => {
      const positionNumber = index + 1;
      [row.querySelector('.order-item-name'), row.querySelector('.order-item-qty')].forEach((input) => {
        const message = validateOrderField(input);
        if (message) {
          errors.push(`Позиция ${positionNumber}: ${message}`);
          if (!firstInvalid) {
            firstInvalid = input;
          }
        }
      });
    });

    if (errors.length > 0) {
      const shown = errors.slice(0, 3).join(' ');
      const rest = errors.length > 3
        ? ` И ещё ${errors.length - 3} ${pluralize(errors.length - 3, 'ошибка', 'ошибки', 'ошибок')}.`
        : '';
      setFormError(`Проверьте выделенные поля. ${shown}${rest}`);
      if (firstInvalid) {
        firstInvalid.focus();
      }
      return false;
    }

    setFormError('');
    return true;
  }

  function collectOrderItems() {
    return getOrderItemRows().map((row, index) => {
      const nameInput = row.querySelector('.order-item-name');
      const qtyInput = row.querySelector('.order-item-qty');
      const unitSelect = row.querySelector('.order-item-unit');
      const unit = unitSelect && UNITS.includes(unitSelect.value) ? unitSelect.value : UNITS[0];

      return {
        id: index + 1,
        clientName: nameInput.value.trim().replace(/\s+/g, ' ').slice(0, MAX_ITEM_NAME),
        supplierName: null,
        supplierSku: null,
        quantity: Number(qtyInput.value),
        unit,
        unitPriceKopecks: null,
        lineTotalKopecks: null,
        shippingEta: null,
        status: 'pending',
      };
    });
  }

  function resetNewOrderForm() {
    closeCatalog(false);
    const form = document.getElementById('new-order-form');
    if (form) {
      form.reset();
    }
    const container = document.getElementById('new-order-items');
    if (container) {
      container.replaceChildren();
    }
    setFormError('');
    addOrderItemRow(false);
    updateOrderFormState();
  }

  function revalidateChangedOrderField(target) {
    if (!target.classList.contains('is-invalid')) {
      return;
    }
    validateOrderField(target);
    const stillInvalid = getOrderItemRows().some((row) => row.querySelector('.is-invalid'));
    if (!stillInvalid) {
      setFormError('');
    }
  }

  function handleOrderItemInput(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches('.order-item-name, .order-item-qty')) {
      return;
    }
    if (target.matches('.order-item-name')) {
      handleCatalogInput(target);
    }
    revalidateChangedOrderField(target);
  }

  function handleOrderItemFieldChange(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches('.order-item-name, .order-item-qty')) {
      return;
    }
    revalidateChangedOrderField(target);
  }

  function handleOrderItemKeydown(event) {
    if (!(event.target instanceof HTMLElement)) {
      return;
    }
    const target = event.target;

    const toggle = target.closest('.order-item-catalog-toggle');
    if (toggle) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const row = toggle.closest('.new-order-item');
        const input = row ? row.querySelector('.order-item-name') : null;
        if (row && input) {
          input.focus();
          openCatalog(row, { highlightFirst: true });
        }
      }
      return;
    }

    if (!target.matches('.order-item-name')) {
      return;
    }
    const row = target.closest('.new-order-item');
    if (!row) {
      return;
    }
    const isOpenForInput = catalogState.isOpen && catalogState.input === target;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpenForInput) {
        openCatalog(row, { highlightFirst: true });
      } else {
        moveCatalogActive(1);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpenForInput) {
        openCatalog(row, { highlightFirst: false });
        moveCatalogActive(-1);
      } else {
        moveCatalogActive(-1);
      }
    } else if (event.key === 'Enter') {
      if (isOpenForInput) {
        event.preventDefault();
        if (catalogState.activeIndex >= 0) {
          selectCatalogOption(catalogState.activeIndex);
        } else {
          closeCatalog(true);
        }
      }
    } else if (event.key === 'Escape') {
      if (isOpenForInput) {
        event.preventDefault();
        event.stopPropagation();
        closeCatalog(true);
      }
    } else if (event.key === 'Tab') {
      if (catalogState.isOpen) {
        closeCatalog(false);
      }
    }
  }

  function handleOrderItemClick(event) {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (!targetEl) {
      return;
    }

    const toggle = targetEl.closest('.order-item-catalog-toggle');
    if (toggle) {
      const toggleRow = toggle.closest('.new-order-item');
      if (!toggleRow) {
        return;
      }
      if (catalogState.isOpen && catalogState.row === toggleRow) {
        closeCatalog(true);
      } else {
        const toggleInput = toggleRow.querySelector('.order-item-name');
        if (toggleInput) {
          toggleInput.focus();
        }
        openCatalog(toggleRow, { highlightFirst: true });
      }
      return;
    }

    const target = targetEl.closest('.order-item-remove');
    if (!target) {
      return;
    }
    const row = target.closest('.new-order-item');
    const rows = getOrderItemRows();
    if (!row || rows.length <= 1) {
      return;
    }

    if (catalogState.isOpen && catalogState.row === row) {
      closeCatalog(false);
    }

    const index = rows.indexOf(row);
    row.remove();
    updateOrderFormState();

    const remaining = getOrderItemRows();
    const nextRow = remaining[Math.min(index, remaining.length - 1)];
    const nextInput = nextRow ? nextRow.querySelector('.order-item-name') : null;
    if (nextInput) {
      nextInput.focus();
    }

    if (!getOrderItemRows().some((itemRow) => itemRow.querySelector('.is-invalid'))) {
      setFormError('');
    }
  }

  function handleNewOrderSubmit(event) {
    event.preventDefault();
    if (!validateOrderForm()) {
      return;
    }

    const items = collectOrderItems();
    if (items.length === 0) {
      setFormError('Добавьте хотя бы одну позицию.');
      return;
    }

    const commentInput = document.getElementById('new-order-comment');
    const comment = commentInput
      ? commentInput.value.trim().replace(/\s+/g, ' ').slice(0, MAX_COMMENT)
      : '';
    const number = getNextOrderNumber();
    const newOrder = {
      id: number,
      number,
      createdAt: new Date().toISOString(),
      defaultState: 'new',
      isCustom: true,
      currency: baseOrder.currency || 'RUB',
      payer: baseOrder.payer,
      seller: baseOrder.seller,
      invoice: null,
      comment,
      items,
    };

    customOrders.unshift(newOrder);
    const stored = persistCustomOrders();

    closeOpenModal('newOrderModal');
    closeCatalog(false);
    selectOrder(newOrder, 'new', {
      pushHistory: true,
      announce: true,
      persist: true,
      scrollBehavior: 'smooth',
    });

    if (stored) {
      showToast(`Заявка № ${number} создана. Цены и сроки появятся после подбора.`);
    } else {
      showToast(`Заявка № ${number} создана, но не сохранилась в браузере и исчезнет после перезагрузки.`, 'danger');
    }
  }

  function handleDeleteOrderClick() {
    if (!currentOrder || !currentOrder.isCustom) {
      return;
    }
    setText('delete-order-number', currentOrder.number);
  }

  function handleConfirmDelete() {
    const order = currentOrder;
    if (!order || !order.isCustom) {
      closeOpenModal('deleteOrderModal');
      return;
    }

    customOrders = customOrders.filter((item) => item.id !== order.id);
    persistCustomOrders();
    removeSavedState(order.id);
    closeOpenModal('deleteOrderModal');

    const state = getSavedState(baseOrder);
    selectOrder(baseOrder, state, {
      pushHistory: true,
      announce: true,
      scrollBehavior: 'smooth',
    });
    showToast(`Заявка № ${order.number} удалена`);
  }

  /* ---------- Подбор товаров администратором (статус «Подбираем товары») ---------- */

  function setMatchError(message) {
    const box = document.getElementById('match-products-error');
    if (!box) {
      return;
    }
    if (message) {
      box.textContent = message;
      box.classList.remove('d-none');
    } else {
      box.textContent = '';
      box.classList.add('d-none');
    }
  }

  function assignMatchItemIds(row) {
    matchItemUid += 1;
    const uid = matchItemUid;
    const pairs = [
      ['.match-supplier-name', '.match-supplier-name-label', 'match-supplier-name'],
      ['.match-supplier-sku', '.match-supplier-sku-label', 'match-supplier-sku'],
      ['.match-unit-price', '.match-unit-price-label', 'match-unit-price'],
      ['.match-shipping-eta', '.match-shipping-eta-label', 'match-shipping-eta'],
    ];

    pairs.forEach(([inputSelector, labelSelector, prefix]) => {
      const input = row.querySelector(inputSelector);
      const label = row.querySelector(labelSelector);
      if (!input) {
        return;
      }
      input.id = `${prefix}-${uid}`;
      if (label) {
        label.htmlFor = input.id;
      }
      if (inputSelector === '.match-supplier-name' || inputSelector === '.match-unit-price') {
        const feedback = input.parentElement ? input.parentElement.querySelector('.invalid-feedback') : null;
        if (feedback) {
          feedback.id = `${prefix}-error-${uid}`;
          input.setAttribute('aria-describedby', feedback.id);
        }
      }
    });
  }

  function buildMatchItemRow(item) {
    const template = document.getElementById('match-item-template');
    if (!template) {
      return null;
    }
    const fragment = template.content.cloneNode(true);
    const row = fragment.querySelector('.match-admin-item');
    if (!row) {
      return null;
    }

    row.setAttribute('data-item-id', String(item.id));
    assignMatchItemIds(row);
    row.querySelector('.match-item-number').textContent = String(item.id);
    row.querySelector('.match-item-client').textContent = item.clientName;
    row.querySelector('.match-item-qty').textContent = `Количество: ${item.quantity} ${item.unit}`;
    row.querySelector('.match-line-total').textContent = '—';
    return row;
  }

  function renderMatchModal() {
    const order = currentOrder;
    const list = document.getElementById('match-products-list');
    if (!order || !list) {
      return;
    }

    const pendingItems = getPendingItems(order);
    const count = pendingItems.length;
    const empty = document.getElementById('match-products-empty');
    const intro = document.getElementById('match-products-intro');
    const submit = document.getElementById('match-products-submit');

    setText('match-order-number', order.number);
    setText(
      'match-pending-summary',
      count > 0
        ? `${formatPositionCount(count)} ${pluralize(count, 'ожидает', 'ожидают', 'ожидают')} подбора`
        : 'все позиции подобраны'
    );

    const rows = pendingItems.map(buildMatchItemRow).filter(Boolean);
    list.replaceChildren(...rows);
    list.classList.toggle('d-none', count === 0);
    if (intro) {
      intro.classList.toggle('d-none', count === 0);
    }
    if (empty) {
      empty.classList.toggle('d-none', count > 0);
    }
    if (submit) {
      submit.disabled = count === 0;
      submit.classList.toggle('d-none', count === 0);
    }
    setMatchError('');
  }

  function updateMatchLineTotal(row) {
    if (!row || !currentOrder) {
      return;
    }
    const priceInput = row.querySelector('.match-unit-price');
    const output = row.querySelector('.match-line-total');
    const itemId = Number(row.getAttribute('data-item-id'));
    const item = currentOrder.items.find((candidate) => candidate.id === itemId);
    if (!priceInput || !output || !item) {
      return;
    }
    const unitPriceKopecks = parsePriceToKopecks(priceInput.value);
    output.textContent = unitPriceKopecks === null
      ? '—'
      : formatMoney(unitPriceKopecks * item.quantity);
  }

  function getMatchSupplierError(input) {
    if (!input) {
      return '';
    }
    const value = input.value.trim().replace(/\s+/g, ' ');
    if (!value) {
      return 'Укажите наименование товара у поставщика.';
    }
    if (value.length > MAX_SUPPLIER_NAME) {
      return `Сократите наименование до ${MAX_SUPPLIER_NAME} символов.`;
    }
    return '';
  }

  function getMatchPriceError(input) {
    if (!input) {
      return '';
    }
    if (!input.value.trim()) {
      return 'Укажите цену за единицу.';
    }
    if (parsePriceToKopecks(input.value) === null) {
      return 'Укажите цену больше 0 и не более 10 000 000 ₽.';
    }
    return '';
  }

  function clearMatchErrorIfValid() {
    const list = document.getElementById('match-products-list');
    if (list && !list.querySelector('.is-invalid')) {
      setMatchError('');
    }
  }

  function handleMatchListInput(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const row = target.closest('.match-admin-item');
    if (!row) {
      return;
    }
    if (target.matches('.match-unit-price')) {
      updateMatchLineTotal(row);
      if (target.classList.contains('is-invalid')) {
        setFieldError(target, getMatchPriceError(target));
      }
    } else if (target.matches('.match-supplier-name') && target.classList.contains('is-invalid')) {
      setFieldError(target, getMatchSupplierError(target));
    }
    clearMatchErrorIfValid();
  }

  function validateMatchForm() {
    const list = document.getElementById('match-products-list');
    if (!list) {
      return false;
    }
    const rows = Array.from(list.querySelectorAll('.match-admin-item'));
    if (rows.length === 0) {
      return false;
    }

    const errors = [];
    let firstInvalid = null;

    rows.forEach((row) => {
      const itemNumber = row.getAttribute('data-item-id') || '';
      const supplierInput = row.querySelector('.match-supplier-name');
      const priceInput = row.querySelector('.match-unit-price');

      const supplierError = getMatchSupplierError(supplierInput);
      if (supplierInput) {
        setFieldError(supplierInput, supplierError);
      }
      if (supplierError) {
        errors.push(`Позиция ${itemNumber}: ${supplierError}`);
        if (!firstInvalid) {
          firstInvalid = supplierInput;
        }
      }

      const priceError = getMatchPriceError(priceInput);
      if (priceInput) {
        setFieldError(priceInput, priceError);
      }
      if (priceError) {
        errors.push(`Позиция ${itemNumber}: ${priceError}`);
        if (!firstInvalid) {
          firstInvalid = priceInput;
        }
      }
    });

    if (errors.length > 0) {
      const shown = errors.slice(0, 3).join(' ');
      const rest = errors.length > 3
        ? ` И ещё ${errors.length - 3} ${pluralize(errors.length - 3, 'ошибка', 'ошибки', 'ошибок')}.`
        : '';
      setMatchError(`Проверьте выделенные поля. ${shown}${rest}`);
      if (firstInvalid) {
        firstInvalid.focus();
      }
      return false;
    }

    setMatchError('');
    return true;
  }

  function collectMatchItems() {
    const list = document.getElementById('match-products-list');
    if (!list) {
      return [];
    }
    return Array.from(list.querySelectorAll('.match-admin-item')).map((row) => {
      const supplierInput = row.querySelector('.match-supplier-name');
      const skuInput = row.querySelector('.match-supplier-sku');
      const priceInput = row.querySelector('.match-unit-price');
      const etaSelect = row.querySelector('.match-shipping-eta');
      const supplierSku = skuInput
        ? skuInput.value.trim().replace(/\s+/g, ' ').slice(0, MAX_SUPPLIER_SKU)
        : '';
      const shippingEta = etaSelect && SHIPPING_ETA_OPTIONS.includes(etaSelect.value)
        ? etaSelect.value
        : SHIPPING_ETA_OPTIONS[1];

      return {
        itemId: Number(row.getAttribute('data-item-id')),
        supplierName: supplierInput.value.trim().replace(/\s+/g, ' ').slice(0, MAX_SUPPLIER_NAME),
        supplierSku: supplierSku || null,
        unitPriceKopecks: parsePriceToKopecks(priceInput.value),
        shippingEta,
      };
    });
  }

  function applyMatchesToOrder(order, matches) {
    const applied = [];

    matches.forEach((match) => {
      if (!Number.isInteger(match.unitPriceKopecks)) {
        return;
      }
      const item = order.items.find((candidate) => candidate.id === match.itemId);
      if (!item || item.status === 'matched') {
        return;
      }
      const lineTotalKopecks = item.quantity * match.unitPriceKopecks;
      item.supplierName = match.supplierName;
      item.supplierSku = match.supplierSku;
      item.unitPriceKopecks = match.unitPriceKopecks;
      item.lineTotalKopecks = lineTotalKopecks;
      item.shippingEta = match.shippingEta;
      item.status = 'matched';
      applied.push({
        id: item.id,
        supplierName: item.supplierName,
        supplierSku: item.supplierSku,
        unitPriceKopecks: item.unitPriceKopecks,
        shippingEta: item.shippingEta,
      });
    });

    if (applied.length === 0) {
      return { stored: true, count: 0 };
    }

    if (order.isCustom) {
      return { stored: persistCustomOrders(), count: applied.length };
    }

    const existing = Array.isArray(builtinEdits[order.id]) ? builtinEdits[order.id] : [];
    applied.forEach((entry) => {
      const index = existing.findIndex((edit) => edit.id === entry.id);
      if (index >= 0) {
        existing[index] = entry;
      } else {
        existing.push(entry);
      }
    });
    builtinEdits[order.id] = existing;
    return { stored: persistOrderEdits(), count: applied.length };
  }

  function handleMatchSubmit(event) {
    event.preventDefault();
    if (!currentOrder || currentState !== 'processing') {
      closeOpenModal('matchProductsModal');
      return;
    }
    if (!validateMatchForm()) {
      return;
    }

    const matches = collectMatchItems();
    const result = applyMatchesToOrder(currentOrder, matches);
    if (result.count === 0) {
      setMatchError('Все позиции уже подобраны — сохранять нечего.');
      return;
    }

    closeOpenModal('matchProductsModal');
    renderCurrent({ announce: true });

    if (result.stored) {
      showToast(`Подбор сохранён: оценено ${formatPositionCount(result.count)}.`);
    } else {
      showToast('Подбор сохранён, но не сохранился в браузере и исчезнет после перезагрузки.', 'danger');
    }
  }

  /* ---------- Тема ---------- */

  function getStoredTheme() {
    const value = readStorage(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  }

  function getPreferredTheme() {
    const stored = getStoredTheme();
    if (stored) {
      return stored;
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme, persist) {
    const isDark = theme === 'dark';
    document.documentElement.setAttribute('data-bs-theme', isDark ? 'dark' : 'light');

    const button = document.getElementById('theme-toggle');
    if (button) {
      const label = isDark ? 'Включить светлую тему' : 'Включить тёмную тему';
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
    }

    const icon = document.getElementById('theme-icon');
    if (icon) {
      icon.className = `bi ${isDark ? 'bi-sun' : 'bi-moon-stars'}`;
    }
    setText('theme-label', isDark ? 'Светлая тема' : 'Тёмная тема');

    if (persist) {
      writeStorage(THEME_KEY, isDark ? 'dark' : 'light');
    }
  }

  function initTheme() {
    const button = document.getElementById('theme-toggle');
    let theme = getPreferredTheme();

    applyTheme(theme, false);

    if (button) {
      button.addEventListener('click', () => {
        theme = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(theme, true);
      });
    }

    if (window.matchMedia) {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleSystemThemeChange = (event) => {
        if (!getStoredTheme()) {
          theme = event.matches ? 'dark' : 'light';
          applyTheme(theme, false);
        }
      };

      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', handleSystemThemeChange);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(handleSystemThemeChange);
      }
    }
  }

  /* ---------- Тост, копирование и открытие счёта ---------- */

  function showToast(message, variant = 'success') {
    const toastEl = document.getElementById('app-toast');
    const messageEl = document.getElementById('toast-message');
    const icon = document.getElementById('toast-icon');

    if (!toastEl || !messageEl) {
      return;
    }

    messageEl.textContent = message;
    if (icon) {
      icon.className = variant === 'danger'
        ? 'bi bi-exclamation-circle-fill text-danger'
        : 'bi bi-check-circle-fill text-success';
    }

    if (window.bootstrap && window.bootstrap.Toast) {
      window.bootstrap.Toast.getOrCreateInstance(toastEl, { delay: 3500 }).show();
    }
  }

  function legacyCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();

    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (error) {
      copied = false;
    }

    area.remove();
    return copied;
  }

  async function copyOrderNumber() {
    if (!currentOrder) {
      return;
    }
    const text = currentOrder.number;
    let copied = false;

    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch (error) {
        copied = false;
      }
    }

    if (!copied) {
      copied = legacyCopy(text);
    }

    if (copied) {
      showToast(`Номер заявки ${text} скопирован`);
    } else {
      showToast('Не удалось скопировать номер. Выделите его вручную.', 'danger');
    }
  }

  function handleDocumentClick(event) {
    if (!(event.target instanceof Element)) {
      return;
    }
    const openTrigger = event.target.closest('[data-open-invoice]');
    if (!openTrigger) {
      return;
    }
    event.preventDefault();

    if (!currentOrder || !isValidState(currentState) || !window.InvoicePdf) {
      showToast('Не удалось сформировать счёт', 'danger');
      return;
    }

    const ctx = buildContext(currentOrder, currentState);
    if (!ctx.invoice.available) {
      showToast('Счёт по этой заявке ещё не сформирован', 'danger');
      return;
    }

    try {
      const result = window.InvoicePdf.open({
        order: currentOrder,
        state: currentState,
        invoice: ctx.invoice,
      });
      if (result.opened) {
        showToast('Счёт открывается в новой вкладке');
      } else {
        showToast('Разрешите всплывающие окна, чтобы открыть счёт', 'danger');
      }
    } catch (error) {
      showToast('Не удалось сформировать PDF-счёт', 'danger');
    }
  }

  /* ---------- Инициализация ---------- */

  function init() {
    initTheme();

    const select = document.getElementById('demo-state');
    if (select) {
      select.addEventListener('change', () => {
        applyState(select.value, { pushHistory: true, announce: true, persist: true });
      });
    }

    const ordersList = document.getElementById('orders-list');
    if (ordersList) {
      ordersList.addEventListener('click', (event) => {
        const card = event.target instanceof Element ? event.target.closest('.order-card') : null;
        if (!card) {
          return;
        }
        const order = findOrder(card.getAttribute('data-order-id'));
        if (!order) {
          return;
        }
        const state = getSavedState(order);
        if (currentOrder && currentOrder.id === order.id && currentState === state) {
          ensureActiveCardVisible('smooth');
          return;
        }
        selectOrder(order, state, { pushHistory: true, announce: true, scrollBehavior: 'smooth' });
      });
    }

    const copyButton = document.getElementById('copy-number');
    if (copyButton) {
      copyButton.addEventListener('click', copyOrderNumber);
    }

    const deleteButton = document.getElementById('delete-order-btn');
    if (deleteButton) {
      deleteButton.addEventListener('click', handleDeleteOrderClick);
    }
    const confirmDelete = document.getElementById('confirm-delete-order');
    if (confirmDelete) {
      confirmDelete.addEventListener('click', handleConfirmDelete);
    }

    const form = document.getElementById('new-order-form');
    if (form) {
      form.addEventListener('submit', handleNewOrderSubmit);
    }

    const itemsContainer = document.getElementById('new-order-items');
    if (itemsContainer) {
      itemsContainer.addEventListener('click', handleOrderItemClick);
      itemsContainer.addEventListener('input', handleOrderItemInput);
      itemsContainer.addEventListener('change', handleOrderItemFieldChange);
      itemsContainer.addEventListener('keydown', handleOrderItemKeydown);
    }

    if (catalogMenu) {
      catalogMenu.addEventListener('mousedown', (event) => {
        /* Не даём списку забрать фокус у поля ввода. */
        event.preventDefault();
      });
      catalogMenu.addEventListener('click', handleCatalogMenuClick);
    }

    const addButton = document.getElementById('add-order-item');
    if (addButton) {
      addButton.addEventListener('click', () => {
        addOrderItemRow(true);
      });
    }

    const newOrderModal = document.getElementById('newOrderModal');
    if (newOrderModal) {
      newOrderModal.addEventListener('show.bs.modal', () => {
        resetNewOrderForm();
      });
      newOrderModal.addEventListener('shown.bs.modal', () => {
        const firstInput = document.querySelector('#new-order-items .order-item-name');
        if (firstInput) {
          firstInput.focus();
        }
      });
      newOrderModal.addEventListener('hide.bs.modal', () => {
        closeCatalog(false);
      });
    }

    const matchForm = document.getElementById('match-products-form');
    if (matchForm) {
      matchForm.addEventListener('submit', handleMatchSubmit);
    }

    const matchList = document.getElementById('match-products-list');
    if (matchList) {
      matchList.addEventListener('input', handleMatchListInput);
    }

    const matchModal = document.getElementById('matchProductsModal');
    if (matchModal) {
      matchModal.addEventListener('show.bs.modal', () => {
        renderMatchModal();
      });
      matchModal.addEventListener('shown.bs.modal', () => {
        const firstInput = document.querySelector('#match-products-list .match-supplier-name');
        if (firstInput) {
          firstInput.focus();
        }
      });
      matchModal.addEventListener('hidden.bs.modal', () => {
        setMatchError('');
      });
    }

    document.addEventListener('click', handleCatalogOutsideClick);
    document.addEventListener('click', handleDocumentClick);
    window.addEventListener('scroll', handleCatalogViewportChange, true);
    window.addEventListener('resize', handleCatalogViewportChange);
    window.addEventListener('popstate', handlePopState);

    const initialOrder = getOrderFromUrl();
    const initialState = getRawStateFromUrl() || getDefaultState(initialOrder);
    selectOrder(initialOrder, initialState, {
      replaceHistory: true,
      announce: false,
      scrollBehavior: 'auto',
    });
  }

  init();
})();
