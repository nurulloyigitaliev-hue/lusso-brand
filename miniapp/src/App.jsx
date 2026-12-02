import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from './api';
import { dict } from './i18n';
import { useApp, useCart, useFav, cartLink, importCartFromUrl, keyOf } from './store';
import { haptic, showBackButton, isTelegram, openLink, closeApp } from './telegram';
import { hideSplash } from './splash';
import { flyToCart } from './fx';
import { isDecant, DECANT_MIN, decantQty } from './constants';
import { filterCatalog } from './catalog';
import { readPendingPay, savePendingPay, clearPendingPay } from './pendingPay';

import Onboarding from './components/Onboarding';
import BottomNav from './components/BottomNav';
import ProductSheet from './components/ProductSheet';
import StoryViewer from './components/StoryViewer';
import ContactSheet from './components/ContactSheet';
import { inStock } from './components/ProductCard';

import Home from './pages/Home';
import Catalog from './pages/Catalog';
import Saved from './pages/Saved';
import Cart from './pages/Cart';
import Checkout from './pages/Checkout';
import Payment from './pages/Payment';
import Profile from './pages/Profile';
import Orders from './pages/Orders';
import AddressFix from './pages/AddressFix';

// Telegram ilovasidan savat bilan kelingan bo'lsa — savat sahifasidan boshlaymiz
const cameWithCart = !isTelegram() && importCartFromUrl();

// Botdagi "📲 Ilovada qayta kiritish" tugmasi: ?fix=<buyurtma id> — manzil oynasi darhol ochiladi
const fixFromBot = Number(new URLSearchParams(window.location.search).get('fix')) || null;

// Sozlamalardagi bank rekvizitlari (to'lov oynasi uchun)
const bankOf = (s) => (s?.bankAccount ? { name: s.bankName, account: s.bankAccount, holder: s.bankHolder } : null);

// Ilova orqa fonga o'tib, shuncha vaqtdan keyin qaytsa — yangi buyurtma cheki so'raladi
const RESUME_FRESH = 2 * 60 * 60 * 1000;

export default function App() {
  const { lang, setLang, user, setUser, settings, setSettings } = useApp();
  const cart = useCart();
  const favCount = useFav((s) => s.ids.length);
  const t = dict[lang] || dict.uz;

  const [onboarded, setOnboarded] = useState(() => {
    try {
      return localStorage.getItem('lusso-onboarded') === '1';
    } catch {
      return true;
    }
  });
  const [tab, setTab] = useState(cameWithCart ? 'cart' : 'home');
  const [screen, setScreen] = useState(fixFromBot ? 'fix' : null); // checkout | payment | orders | fix
  const [fix, setFix] = useState(fixFromBot ? { id: fixFromBot, from: null } : null); // qaysi buyurtma manzili
  const [sheet, setSheet] = useState(null);
  const [storyIndex, setStoryIndex] = useState(null);
  const [toast, setToast] = useState(null);
  const [searchFocus, setSearchFocus] = useState(false);

  const [allProducts, setAllProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [stories, setStories] = useState([]);
  const [bestsellers, setBestsellers] = useState([]);
  const [loading, setLoading] = useState(true);

  const [category, setCategory] = useState('all');
  const [brand, setBrand] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('');

  const [orderResult, setOrderResult] = useState(null); // { order, bank, resumed?, from? }

  // ---------- Boshlang'ich yuklash ----------
  useEffect(() => {
    api
      .auth(lang)
      .then((res) => {
        setUser(res.user);
        setSettings(res.settings);
        if (res.user?.language && res.user.language !== lang) setLang(res.user.language);
      })
      .catch((e) => showToast(e.message));

    api.stories().then(setStories).catch(() => {});
    api.bestsellers().then(setBestsellers).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- Katalog ----------
  // Butun katalog bir marta olinadi; kategoriya, brend, saralash va qidiruv
  // telefonning o'zida bajariladi — har bosishda serverni kutib o'tirmaydi.
  // Ilovaga qaytilganda (fon rejimidan) ro'yxat jimgina yangilanadi.
  useEffect(() => {
    let lastLoad = 0;
    const load = () => {
      lastLoad = Date.now();
      return api.catalog().then((res) => {
        setAllProducts(res.products);
        setCategories(res.categories);
      });
    };

    load()
      .catch((e) => showToast(e.message))
      .finally(() => {
        setLoading(false);
        hideSplash();
      });

    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLoad > 60 * 1000) load().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const products = useMemo(
    () => filterCatalog(allProducts, { category, search, sort, brand }),
    [allProducts, category, search, sort, brand]
  );

  // ---------- Telegram orqaga tugmasi ----------
  useEffect(() => {
    if (storyIndex !== null) return showBackButton(() => setStoryIndex(null));
    if (screen) {
      const back = screen === 'fix' ? fix?.from : screen === 'payment' ? orderResult?.from : null;
      return showBackButton(() => setScreen(back || null));
    }
    if (sheet) return showBackButton(() => setSheet(null));
    if (tab !== 'home') return showBackButton(() => setTab('home'));
    return undefined;
  }, [screen, sheet, tab, storyIndex, fix, orderResult]);

  // ---------- To'lanmagan buyurtma: chek yuklash oynasini qayta ochish ----------
  // Mijoz to'lov oynasidan bank ilovasiga o'tib pul o'tkazadi; qaytib kirganda
  // (ilova qayta ochilgan yoki orqa fondan qaytgan bo'lsa) chek yuklash oynasi
  // yana ochiladi — chek yuborilmaguncha yoki admin holatni o'zgartirguncha.
  const screenRef = useRef(screen);
  screenRef.current = screen;

  useEffect(() => {
    let hiddenAt = 0;
    const resume = (maxAge) => {
      const p = readPendingPay();
      if (!p || screenRef.current || (maxAge && Date.now() - p.at > maxAge)) return;
      api
        .myOrders()
        .then((list) => {
          const o = list.find((x) => x.id === p.order.id);
          if (o?.status !== 'PENDING_PAYMENT') return clearPendingPay(p.order.id);
          if (screenRef.current) return;
          setOrderResult({ order: o, bank: p.bank, resumed: true });
          setSheet(null);
          setStoryIndex(null);
          setScreen('payment');
        })
        .catch(() => {});
    };

    resume();
    const onVisible = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 3000) resume(RESUME_FRESH);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bo'lim almashganda tepaga
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);

  function showToast(text) {
    setToast({ text, id: Date.now() });
  }

  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(id);
  }, [toast]);

  const changeLang = (value) => {
    setLang(value);
    api.setLanguage(value).catch(() => {});
  };

  const goCatalog = (slug, focusSearch = false) => {
    setCategory(slug || 'all');
    setBrand('');
    setSearchFocus(focusSearch);
    setTab('catalog');
  };

  // Joriy kategoriyadagi brendlar (filtr chiplari uchun)
  const brands = useMemo(() => {
    const list = allProducts.filter((p) => (category === 'all' ? !isDecant(p) : p.category?.slug === category));
    return [...new Set(list.map((p) => p.brand).filter(Boolean))].sort();
  }, [allProducts, category]);

  // ---------- Savat ----------
  // Gramli atirlar kamida DECANT_MIN ta olinadi — yetmasa, nechta qolgani
  const decantShortOf = (items) => {
    const n = decantQty(items, allProducts);
    return n > 0 && n < DECANT_MIN ? DECANT_MIN - n : 0;
  };
  const decantShort = decantShortOf(cart.items);

  const addToCart = (item, imgEl) => {
    cart.add(item);
    flyToCart(imgEl);
    const short = decantShortOf(useCart.getState().items);
    showToast(short ? `${t.addedToCart} ${t.decantMore(short)}` : t.addedToCart);
  };

  // Kartadagi "+" — bitta variant bo'lsa darhol qo'shadi, bir nechta bo'lsa oynani ochadi
  const quickAdd = (product, imgEl) => {
    const available = (product.variants || []).filter((v) => v.stock > 0);
    if (available.length > 1) {
      setSheet(product);
      return false;
    }
    const v = available[0];
    if (!v && product.variants?.length) {
      showToast(t.outOfStock);
      haptic('error');
      return false;
    }
    addToCart(
      {
        productId: product.id,
        variantId: v?.id || null,
        name: lang === 'ru' ? product.nameRu : product.nameUz,
        variant: v?.label || null,
        price: product.price + (v?.extraPrice || 0),
        image: product.images?.[0]?.url,
        qty: 1,
      },
      imgEl
    );
    return true;
  };

  // Kartalarga doim bir xil funksiya beriladi — shunda ular (memo) behuda qayta chizilmaydi
  const quickAddRef = useRef(quickAdd);
  quickAddRef.current = quickAdd;
  const onQuickAdd = useCallback((product, imgEl) => quickAddRef.current(product, imgEl), []);

  // Qo'shimcha taklif ("... ham qo'shilsinmi?").
  // Tugma bosib qo'shilgan mahsulot savatda turgan ekan — taklif o'sha mahsulotda
  // "qotib" turadi va tugma yoqiq ko'rinadi. Aks holda yangi taklif tanlanadi:
  // savatda ko'zoynak bo'lsa — atir, bo'lmasa katalogdagi eng arzon, savatda yo'q
  // mahsulot. Gramli atirlar taklif qilinmaydi — ular kamida DECANT_MIN ta olinadi,
  // bittasi qo'shilsa buyurtma berib bo'lmay qolardi.
  const upsellItem = cart.upsellKey ? cart.items.find((i) => keyOf(i) === cart.upsellKey) : null;
  const upsellOn = Boolean(upsellItem);

  const upsell = useMemo(() => {
    if (!allProducts.length || !cart.items.length) return null;

    if (upsellItem) {
      // Mahsulot katalogdan olib tashlangan bo'lsa — savatdagi ma'lumotdan
      return (
        allProducts.find((p) => p.id === upsellItem.productId) || {
          id: upsellItem.productId,
          nameUz: upsellItem.name,
          nameRu: upsellItem.name,
          price: upsellItem.price,
          images: upsellItem.image ? [{ url: upsellItem.image }] : [],
        }
      );
    }

    const others = cart.items.filter((i) => i !== upsellItem);
    if (!others.length) return null;
    const inCart = new Set(cart.items.map((i) => i.productId));
    const available = allProducts.filter((p) => !inCart.has(p.id) && !isDecant(p) && inStock(p));
    if (!available.length) return null;

    const hasGlasses = others.some((i) => {
      const p = allProducts.find((x) => x.id === i.productId);
      return p?.category?.slug === 'glasses';
    });

    if (hasGlasses) {
      const perfume = available
        .filter((p) => p.category?.slug === 'perfume')
        .sort((a, b) => a.price - b.price)[0];
      if (perfume) return perfume;
    }

    return [...available].sort((a, b) => a.price - b.price)[0] || null;
  }, [allProducts, cart.items, upsellItem]);

  const toggleUpsell = () => {
    if (upsellItem) {
      cart.remove(cart.upsellKey);
      cart.setUpsellKey(null);
      return;
    }
    if (!upsell) return;
    const v = (upsell.variants || []).find((x) => x.stock > 0);
    if (!v && upsell.variants?.length) return;
    const item = {
      productId: upsell.id,
      variantId: v?.id || null,
      name: lang === 'ru' ? upsell.nameRu : upsell.nameUz,
      variant: v?.label || null,
      price: upsell.price + (v?.extraPrice || 0),
      image: upsell.images?.[0]?.url,
      qty: 1,
    };
    cart.add(item);
    cart.setUpsellKey(keyOf(item));
  };

  const reorder = (order) => {
    (order.items || []).forEach((i) =>
      cart.add({
        productId: i.productId,
        variantId: i.variantId,
        name: lang === 'ru' && i.nameRu ? i.nameRu : i.name,
        variant: i.variant,
        price: i.price,
        image: i.image,
        qty: i.qty,
      })
    );
    setScreen(null);
    setTab('cart');
    showToast(t.addedToCart);
  };

  // Telegram ilovasida buyurtma berish o'chiq bo'lsa (serverdagi TELEGRAM_ORDERS),
  // buyurtma sayt orqali beriladi: savat bilan birga brauzerda ochamiz
  const orderInBrowser = isTelegram() && settings?.telegramOrders === false;

  const checkout = () => {
    if (decantShort) {
      haptic('error');
      showToast(t.decantMin);
      return;
    }
    if (!orderInBrowser) {
      setScreen('checkout');
      return;
    }
    haptic('light');
    openLink(cartLink(cart.items));
  };

  // ---------- Onboarding ----------
  if (!onboarded) {
    return (
      <Onboarding
        t={t}
        onDone={() => {
          try {
            localStorage.setItem('lusso-onboarded', '1');
          } catch {
            /* ignore */
          }
          setOnboarded(true);
        }}
      />
    );
  }

  const catalogSource = allProducts;
  // "Hammasi" ro'yxatida quyma atirlar ko'rinmaydi (qidiruvda topiladi)
  const catalogList = category === 'all' && !search.trim() ? products.filter((p) => !isDecant(p)) : products;

  return (
    <>
      <div key={tab}>
        {tab === 'home' && (
          <Home
            t={t}
            lang={lang}
            user={user}
            stories={stories}
            products={catalogSource}
            categories={categories}
            bestsellers={bestsellers}
            loading={loading}
            onOpen={setSheet}
            onQuickAdd={onQuickAdd}
            goCatalog={goCatalog}
            onStoryClick={(i) => setStoryIndex(i)}
            onLang={() => changeLang(lang === 'ru' ? 'uz' : 'ru')}
          />
        )}

        {tab === 'catalog' && (
          <Catalog
            t={t}
            lang={lang}
            categories={categories}
            brands={brands}
            products={catalogList}
            loading={loading}
            category={category}
            setCategory={setCategory}
            brand={brand}
            setBrand={setBrand}
            search={search}
            setSearch={setSearch}
            sort={sort}
            setSort={setSort}
            onOpen={setSheet}
            onQuickAdd={onQuickAdd}
            autoFocus={searchFocus}
          />
        )}

        {tab === 'saved' && (
          <Saved
            t={t}
            lang={lang}
            products={catalogSource}
            onOpen={setSheet}
            onQuickAdd={onQuickAdd}
            goCatalog={() => goCatalog()}
          />
        )}

        {tab === 'cart' && (
          <Cart
            t={t}
            lang={lang}
            items={cart.items}
            inc={cart.inc}
            dec={cart.dec}
            remove={cart.remove}
            settings={settings}
            upsell={upsell}
            upsellOn={upsellOn}
            onToggleUpsell={toggleUpsell}
            goCatalog={() => goCatalog()}
            orderInBrowser={orderInBrowser}
            decantShort={decantShort}
            onCheckout={checkout}
          />
        )}

        {tab === 'profile' && (
          <Profile
            t={t}
            lang={lang}
            setLang={changeLang}
            user={user}
            settings={settings}
            onOrders={() => setScreen('orders')}
            onSaved={() => setTab('saved')}
          />
        )}
      </div>

      <BottomNav
        tab={tab}
        setTab={(k) => {
          setSearchFocus(false);
          setTab(k);
        }}
        cartCount={cart.count()}
        favCount={favCount}
        t={t}
      />

      {storyIndex !== null && stories.length > 0 && (
        <StoryViewer
          stories={stories}
          startIndex={storyIndex}
          lang={lang}
          t={t}
          onClose={() => setStoryIndex(null)}
          onShop={(story) => {
            setStoryIndex(null);
            // Mahsulotdan yaratilgan story — link "product:<id>" ko'rinishida
            const pid = story?.link?.startsWith('product:') && Number(story.link.slice(8));
            const prod = pid && allProducts.find((p) => p.id === pid);
            if (prod) return setSheet(prod);
            const cat = story?.link && categories.find((c) => c.slug === story.link);
            goCatalog(cat ? cat.slug : undefined);
          }}
        />
      )}

      {sheet && (
        <ProductSheet
          product={sheet}
          lang={lang}
          t={t}
          settings={settings}
          onClose={() => setSheet(null)}
          onAdd={addToCart}
        />
      )}

      {screen === 'checkout' && (
        <Checkout
          t={t}
          user={user}
          items={cart.items}
          settings={settings}
          onBack={() => setScreen(null)}
          onCreated={(res) => {
            savePendingPay(res.order, res.bank);
            setOrderResult(res);
            cart.clear();
            setScreen('payment');
          }}
        />
      )}

      {screen === 'payment' && orderResult && (
        <Payment
          key={orderResult.order.id}
          t={t}
          order={orderResult.order}
          bank={bankOf(settings) || orderResult.bank}
          resumed={Boolean(orderResult.resumed)}
          from={orderResult.from}
          onUploaded={() => clearPendingPay(orderResult.order.id)}
          onDone={() => {
            setScreen(orderResult.from || null);
            if (!orderResult.from) setTab('home');
          }}
        />
      )}

      {screen === 'orders' && (
        <Orders
          t={t}
          lang={lang}
          onBack={() => setScreen(null)}
          onReorder={reorder}
          onPay={(order) => {
            setOrderResult({ order, resumed: true, from: 'orders' });
            setScreen('payment');
          }}
          onFix={(id) => {
            setFix({ id, from: 'orders' });
            setScreen('fix');
          }}
        />
      )}

      {screen === 'fix' && fix && (
        <AddressFix
          key={fix.id}
          t={t}
          orderId={fix.id}
          onBack={() => setScreen(fix.from)}
          onDone={() => {
            // Botdan kelgan bo'lsa — ilova yopiladi, mijoz botda tasdiq xabarini ko'radi
            if (!fix.from && isTelegram()) closeApp();
            setScreen(fix.from);
          }}
        />
      )}

      <ContactSheet t={t} />

      {toast && (
        <div className="toast" key={toast.id}>
          {toast.text}
        </div>
      )}
    </>
  );
}
