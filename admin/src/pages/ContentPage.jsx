import { useEffect, useState } from 'react';
import api from '../api';
import ImageUploader from '../components/ImageUploader';
import { frameStyle, thumb } from '../framing';

// Storylar va kategoriyalar shu sahifada boshqariladi
export default function ContentPage({ toast }) {
  const [stories, setStories] = useState([]);
  const [categories, setCategories] = useState([]);

  const [storyImages, setStoryImages] = useState([]);
  const [storyTitleUz, setStoryTitleUz] = useState('');
  const [storyTitleRu, setStoryTitleRu] = useState('');
  const [storyLink, setStoryLink] = useState('');

  // Mavjud mahsulotdan story
  const [products, setProducts] = useState([]);
  const [pickOpen, setPickOpen] = useState(false);
  const [pickQuery, setPickQuery] = useState('');

  const [cat, setCat] = useState({ slug: '', nameUz: '', nameRu: '', emoji: '' });
  // Tahrirlanayotgan kategoriya
  const [editId, setEditId] = useState(null);
  const [editCat, setEditCat] = useState({ emoji: '', nameUz: '', nameRu: '', imageUrl: '', noteUz: '', noteRu: '' });

  const load = () => {
    api.stories().then(setStories).catch((e) => toast(e.message, true));
    api.categories().then(setCategories).catch(() => {});
  };

  const openPicker = () => {
    setPickOpen((v) => !v);
    if (!products.length) api.products().then(setProducts).catch((e) => toast(e.message, true));
  };

  // Story rasmi — mahsulotning birinchi rasmi, "Xarid qilish" shu mahsulotni ochadi
  const storyFromProduct = async (p) => {
    const img = p.images?.[0]?.url;
    if (!img) return toast("Bu mahsulotda rasm yo'q", true);
    try {
      await api.createStory({
        imageUrl: img,
        titleUz: p.nameUz,
        titleRu: p.nameRu || p.nameUz,
        link: `product:${p.id}`,
      });
      toast("Story qo'shildi ✅");
      load();
    } catch (e) {
      toast(e.message, true);
    }
  };

  const picked = products.filter((p) => {
    const q = pickQuery.trim().toLowerCase();
    return !q || [p.nameUz, p.nameRu, p.brand].some((v) => v?.toLowerCase().includes(q));
  });

  useEffect(load, []);

  const addStory = async () => {
    if (!storyImages[0]) return toast('Avval rasm yuklang', true);
    try {
      await api.createStory({
        imageUrl: storyImages[0],
        titleUz: storyTitleUz,
        titleRu: storyTitleRu || storyTitleUz,
        link: storyLink || null,
      });
      toast("Story qo'shildi ✅");
      setStoryImages([]);
      setStoryTitleUz('');
      setStoryTitleRu('');
      setStoryLink('');
      load();
    } catch (e) {
      toast(e.message, true);
    }
  };

  const delStory = async (id) => {
    if (!confirm("Story o'chirilsinmi?")) return;
    await api.deleteStory(id).catch((e) => toast(e.message, true));
    load();
  };

  const addCategory = async () => {
    if (!cat.slug || !cat.nameUz) return toast("Slug va nom to'ldiring", true);
    try {
      await api.createCategory({ ...cat, nameRu: cat.nameRu || cat.nameUz });
      toast("Kategoriya qo'shildi ✅");
      setCat({ slug: '', nameUz: '', nameRu: '', emoji: '' });
      load();
    } catch (e) {
      toast(e.message, true);
    }
  };

  const startEdit = (c) => {
    setEditId(c.id);
    setEditCat({
      emoji: c.emoji || '',
      nameUz: c.nameUz || '',
      nameRu: c.nameRu || '',
      imageUrl: c.imageUrl || '',
      noteUz: c.noteUz || '',
      noteRu: c.noteRu || '',
    });
  };

  const saveCategory = async () => {
    if (!editCat.nameUz.trim()) return toast('Nomini kiriting', true);
    try {
      await api.updateCategory(editId, {
        emoji: editCat.emoji.trim(),
        nameUz: editCat.nameUz.trim(),
        nameRu: editCat.nameRu.trim() || editCat.nameUz.trim(),
        imageUrl: editCat.imageUrl || null,
        noteUz: editCat.noteUz.trim(),
        noteRu: editCat.noteRu.trim(),
      });
      toast('Kategoriya saqlandi ✅');
      setEditId(null);
      load();
    } catch (e) {
      toast(e.message, true);
    }
  };

  const delCategory = async (id) => {
    if (!confirm("Kategoriya o'chirilsinmi?")) return;
    try {
      await api.deleteCategory(id);
      load();
    } catch (e) {
      toast(e.message, true);
    }
  };

  return (
    <>
      <div className="page-head">
        <h1>Story va kategoriyalar</h1>
      </div>

      <div className="grid-2">
        {/* ---------- STORY ---------- */}
        <div className="card">
          <h3 style={{ margin: '0 0 14px', fontSize: 16 }}>📸 Storylar</h3>

          <div className="img-list">
            {stories.map((s) => (
              <div className="img-item" key={s.id}>
                <img src={thumb(s.imageUrl, 480)} alt="" loading="lazy" />
                <button className="del" onClick={() => delStory(s.id)}>
                  ✕
                </button>
                <div className="main-tag">{s.titleUz}</div>
              </div>
            ))}
          </div>

          <ImageUploader
            images={storyImages}
            onChange={setStoryImages}
            onError={(m) => toast(m, true)}
          />

          <div className="grid-2" style={{ marginTop: 12 }}>
            <input
              className="input"
              placeholder="Sarlavha (uz)"
              value={storyTitleUz}
              onChange={(e) => setStoryTitleUz(e.target.value)}
            />
            <input
              className="input"
              placeholder="Заголовок (ru)"
              value={storyTitleRu}
              onChange={(e) => setStoryTitleRu(e.target.value)}
            />
          </div>

          <div style={{ marginTop: 10 }}>
            <label className="label">"Xarid qilish" tugmasi qaysi bo'limni ochsin?</label>
            <select className="input" value={storyLink} onChange={(e) => setStoryLink(e.target.value)}>
              <option value="">Butun katalog</option>
              {categories.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.emoji} {c.nameUz}
                </option>
              ))}
            </select>
          </div>

          <button className="btn full" style={{ marginTop: 12 }} onClick={addStory}>
            + Story qo'shish
          </button>

          <button className="btn full gold" style={{ marginTop: 8 }} onClick={openPicker}>
            {pickOpen ? '✕ Yopish' : "🛍 Mahsulotdan story qo'shish"}
          </button>

          {pickOpen && (
            <div className="story-pick">
              <input
                className="input"
                placeholder="Mahsulot qidirish…"
                value={pickQuery}
                onChange={(e) => setPickQuery(e.target.value)}
              />
              <p className="muted" style={{ margin: '8px 0', fontSize: 12 }}>
                Mahsulotni bosing — rasmi story bo'ladi, "Xarid qilish" tugmasi shu mahsulotni ochadi.
              </p>
              <div className="story-pick-grid">
                {picked.map((p) => {
                  const used = stories.some((s) => s.link === `product:${p.id}`);
                  return (
                    <button
                      key={p.id}
                      className={`story-pick-item ${used ? 'used' : ''}`}
                      disabled={used}
                      onClick={() => storyFromProduct(p)}
                    >
                      {p.images?.[0]?.url ? <img src={thumb(p.images[0].url)} alt="" loading="lazy" /> : <span>📷</span>}
                      <b>{p.nameUz}</b>
                      {used && <i>✓ story</i>}
                    </button>
                  );
                })}
                {!picked.length && <span className="muted">Topilmadi</span>}
              </div>
            </div>
          )}
        </div>

        {/* ---------- KATEGORIYALAR ---------- */}
        <div className="card">
          <h3 style={{ margin: '0 0 14px', fontSize: 16 }}>🗂 Kategoriyalar</h3>

          {categories.map((c) =>
            editId === c.id ? (
              <div key={c.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
                <label className="label">Plitka rasmi (bosh sahifadagi kategoriya rasmi)</label>
                <ImageUploader
                  images={editCat.imageUrl ? [editCat.imageUrl] : []}
                  onChange={(list) => setEditCat((s) => ({ ...s, imageUrl: list[0] || '' }))}
                  onError={(m) => toast(m, true)}
                  single
                  autoFrame
                  aspect="1 / 1"
                />
                {!editCat.imageUrl && (
                  <div className="hint" style={{ marginTop: 6 }}>
                    Rasm qo'yilmasa — shu kategoriyadagi birinchi mahsulot rasmi chiqadi
                  </div>
                )}
                <div className="grid-2" style={{ marginTop: 12 }}>
                  <input
                    className="input"
                    placeholder="Emoji"
                    value={editCat.emoji}
                    onChange={(e) => setEditCat({ ...editCat, emoji: e.target.value })}
                  />
                  <input
                    className="input"
                    placeholder="Nomi (uz)"
                    value={editCat.nameUz}
                    onChange={(e) => setEditCat({ ...editCat, nameUz: e.target.value })}
                  />
                </div>
                <input
                  className="input"
                  style={{ marginTop: 10 }}
                  placeholder="Название (ru)"
                  value={editCat.nameRu}
                  onChange={(e) => setEditCat({ ...editCat, nameRu: e.target.value })}
                />
                <label className="label" style={{ marginTop: 12 }}>
                  Katalogdagi yozuv (kategoriya ochilganda tepada chiqadi)
                </label>
                <textarea
                  className="input"
                  rows={2}
                  placeholder="Masalan: Premium luks sifatli atirlar"
                  value={editCat.noteUz}
                  onChange={(e) => setEditCat({ ...editCat, noteUz: e.target.value })}
                />
                <textarea
                  className="input"
                  rows={2}
                  style={{ marginTop: 10 }}
                  placeholder="Надпись (ru) — например: Премиальные ароматы люкс-качества"
                  value={editCat.noteRu}
                  onChange={(e) => setEditCat({ ...editCat, noteRu: e.target.value })}
                />
                <div className="hint" style={{ marginTop: 6 }}>
                  Bo'sh qoldirilsa — yozuv chiqmaydi. Ruschasi bo'sh bo'lsa, rus tilida ham o'zbekchasi chiqadi.
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button className="btn sm" style={{ flex: 1 }} onClick={saveCategory}>
                    💾 Saqlash
                  </button>
                  <button className="btn sm light" style={{ flex: 1 }} onClick={() => setEditId(null)}>
                    Bekor qilish
                  </button>
                </div>
              </div>
            ) : (
              <div className="info-row cat-row" key={c.id}>
                <span className="cat-thumb" title="Rasmni o'zgartirish" onClick={() => startEdit(c)}>
                  {c.imageUrl ? <img src={thumb(c.imageUrl)} alt="" style={frameStyle(c.imageUrl)} /> : c.emoji || '🖼'}
                </span>
                <span className="cat-name">
                  {c.emoji} {c.nameUz}
                  <small>{c._count?.products ?? 0} ta mahsulot</small>
                  {c.noteUz && <small className="cat-note-preview">📝 {c.noteUz}</small>}
                </span>
                <span className="cat-actions">
                  <button className="btn sm light" onClick={() => startEdit(c)}>
                    ✏️
                  </button>
                  <button className="btn sm danger" onClick={() => delCategory(c.id)}>
                    🗑
                  </button>
                </span>
              </div>
            )
          )}

          <div className="grid-2" style={{ marginTop: 16 }}>
            <input
              className="input"
              placeholder="slug (masalan: watches)"
              value={cat.slug}
              onChange={(e) => setCat({ ...cat, slug: e.target.value })}
            />
            <input
              className="input"
              placeholder="Emoji (⌚)"
              value={cat.emoji}
              onChange={(e) => setCat({ ...cat, emoji: e.target.value })}
            />
          </div>
          <div className="grid-2" style={{ marginTop: 10 }}>
            <input
              className="input"
              placeholder="Nomi (uz)"
              value={cat.nameUz}
              onChange={(e) => setCat({ ...cat, nameUz: e.target.value })}
            />
            <input
              className="input"
              placeholder="Название (ru)"
              value={cat.nameRu}
              onChange={(e) => setCat({ ...cat, nameRu: e.target.value })}
            />
          </div>

          <button className="btn full" style={{ marginTop: 12 }} onClick={addCategory}>
            + Kategoriya qo'shish
          </button>
        </div>
      </div>
    </>
  );
}
