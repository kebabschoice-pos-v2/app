import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { withAsyncTimeout } from "@/lib/async-timeout";
import { supabase } from "@/integrations/supabase/client";
import { resolveAuthenticatedUser } from "@/integrations/supabase/auth-guard";
import { isOutletDeletedOrArchived } from "@/services/outlet.service";
import {
  UtensilsCrossed,
  Plus,
  Search,
  MapPin,
  Edit2,
  Trash2,
  CheckCircle2,
  XCircle,
  RefreshCw,
  X,
  LayoutGrid,
  Table as TableIcon,
  Tag,
  TrendingUp,
  Image as ImageIcon,
  Upload,
  Layers,
  Store,
  Check,
  PlusCircle,
  AlertTriangle,
  AlertCircle,
  BookOpen,
  Wheat,
  Scale,
  Flame,
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  Sparkles,
  RotateCw,
  ZoomIn,
  ZoomOut,
  Move,
  Percent,
  BadgePercent,
  DollarSign,
  Eye,
  ShoppingCart,
  ShieldAlert,
  Info,
  GripVertical,
  Hand,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  isSystemCategory,
  isValidUuid,
  getMenuItems,
  fetchMenuItemVariantGroups,
  getBusinessOutlets,
  getInventoryIngredients,
  resolveActiveBusinessId,
  syncMenuRecipesWithInventory,
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
  toggleMenuItemStatus,
  assignMenuOutlet,
  uploadMenuImage,
  convertRecipeToInventoryQuantity,
  type MenuCategory,
  type MenuItem,
  type MenuModifier,
  type MenuVariantOption,
  type MenuVariantGroup,
  type MenuModifierOption,
  type RecipeItem,
  type MenuOutletInfo,
  type InventoryIngredient,
  type MenuItemInput,
} from "@/services/menu.service";
import {
  computeRecipeUnitBomCost,
  resolveInventoryIngredientParams,
} from "@/lib/bom-analytics";
import { validateVariantGroupsInput } from "@/lib/menu-variants";
import { getManagerPermissions, type ManagerPermissions } from "@/services/manager-permissions.service";
import { cn } from "@/lib/utils";
import { MenuPhotoFrame } from "@/components/kebabschoicepos/MenuPhotoFrame";
import { resolveMenuPhotoFraming } from "@/components/kebabschoicepos/menuPhoto";

interface IndonesianPriceInputProps {
  value: number | null | undefined;
  onChange: (val: number | null) => void;
  placeholder?: string;
  className?: string;
  allowNull?: boolean;
  prefix?: string;
  required?: boolean;
  disabled?: boolean;
  min?: number;
  max?: number;
  id?: string;
  name?: string;
}

function IndonesianPriceInput({
  value,
  onChange,
  placeholder = "0",
  className,
  allowNull = false,
  prefix = "Rp",
  ...props
}: IndonesianPriceInputProps) {
  const [internalText, setInternalText] = useState<string | null>(null);

  const formattedPropValue = useMemo(() => {
    if (value === null || value === undefined) return "";
    return new Intl.NumberFormat("id-ID").format(value);
  }, [value]);

  const displayVal = internalText !== null ? internalText : formattedPropValue;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawDigits = e.target.value.replace(/[^\d]/g, "");
    if (!rawDigits) {
      setInternalText("");
      onChange(allowNull ? null : 0);
      return;
    }
    // Parse integer, automatically stripping any leading zeros (e.g. 011000 -> 11000)
    const parsed = parseInt(rawDigits, 10);
    const num = isNaN(parsed) ? 0 : parsed;
    // Format strictly using Intl.NumberFormat("id-ID")
    const formatted = new Intl.NumberFormat("id-ID").format(num);
    setInternalText(formatted);
    onChange(num);
  };

  const handleFocus = () => {
    if (value === 0) {
      setInternalText("");
    } else if (value !== null && value !== undefined) {
      setInternalText(new Intl.NumberFormat("id-ID").format(value));
    }
  };

  const handleBlur = () => {
    setInternalText(null);
  };

  return (
    <div className="relative flex items-center w-full">
      {prefix && (
        <span className="absolute left-3 text-xs font-bold text-muted-foreground select-none pointer-events-none">
          {prefix}
        </span>
      )}
      <Input
        type="text"
        inputMode="numeric"
        value={displayVal}
        placeholder={placeholder}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={cn(prefix ? "pl-9" : "", className)}
        {...props}
      />
    </div>
  );
}

export function MenuManagement() {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [outlets, setOutlets] = useState<MenuOutletInfo[]>([]);
  const [inventoryIngredients, setInventoryIngredients] = useState<InventoryIngredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "inactive">("all");
  const [userRole, setUserRole] = useState<string>("owner");
  const [managerPermissions, setManagerPermissions] = useState<ManagerPermissions | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");

  // Modal 1: Add / Edit Menu Item (Redesigned to 3 main tabs: info, pricing, variants_recipe)
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [formActiveTab, setFormActiveTab] = useState<"info" | "pricing" | "variants_recipe">(
    "info",
  );

  // Menu Form State
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [categoryName, setCategoryName] = useState<string>("");
  const [description, setDescription] = useState("");
  const [sku, setSku] = useState("");
  const [price, setPrice] = useState<number>(0);
  const [costPrice, setCostPrice] = useState<number>(0);
  const [promoPrice, setPromoPrice] = useState<number | null>(null);
  const [channelGofood, setChannelGofood] = useState<number | null>(null);
  const [channelGrabfood, setChannelGrabfood] = useState<number | null>(null);
  const [channelShopeefood, setChannelShopeefood] = useState<number | null>(null);
  const [ojolPriceOpen, setOjolPriceOpen] = useState(false);
  const [taxRate, setTaxRate] = useState<number>(0);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageCropPosition, setImageCropPosition] = useState<{ x: number; y: number }>({
    x: 50,
    y: 50,
  });
  const [imageZoom, setImageZoom] = useState<number>(1.0);
  const [imageRotation, setImageRotation] = useState<number>(0);
  const [imageAspectRatio, setImageAspectRatio] = useState<
    "original" | "1:1" | "16:9" | "custom" | string
  >("original");
  const [imageNaturalDimensions, setImageNaturalDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [active, setActive] = useState<boolean>(true);
  const [modifiers, setModifiers] = useState<MenuModifier[]>([]);
  const [variantGroups, setVariantGroups] = useState<MenuVariantGroup[]>([]);
  const [variants, setVariants] = useState<MenuVariantOption[]>([]);
  const [customModifiers, setCustomModifiers] = useState<MenuModifierOption[]>([]);
  const [addons, setAddons] = useState<MenuVariantOption[]>([]);
  const [recipeItems, setRecipeItems] = useState<RecipeItem[]>([]);
  const [outletAssignments, setOutletAssignments] = useState<
    { outlet_id: string; outlet_name: string; available: boolean; selling_price: number | null }[]
  >([]);
  const [uploadingImage, setUploadingImage] = useState(false);

  // Dedicated Photo Editor Modal State
  const [isPhotoEditorOpen, setIsPhotoEditorOpen] = useState(false);
  const [editorImageUrl, setEditorImageUrl] = useState<string>("");
  const [editorCropPosition, setEditorCropPosition] = useState<{ x: number; y: number }>({
    x: 50,
    y: 50,
  });
  const [editorZoom, setEditorZoom] = useState<number>(1.0);
  const [editorRotation, setEditorRotation] = useState<number>(0);
  const [editorAspectRatio, setEditorAspectRatio] = useState<
    "original" | "1:1" | "16:9" | "custom" | string
  >("original");
  const [editorNaturalDimensions, setEditorNaturalDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [editorUrlInput, setEditorUrlInput] = useState<string>("");
  const [isCanvasDragging, setIsCanvasDragging] = useState(false);
  const dragStartPos = useRef<{ x: number; y: number; cropX: number; cropY: number }>({
    x: 0,
    y: 0,
    cropX: 50,
    cropY: 50,
  });
  const canvasRef = useRef<HTMLDivElement>(null);
  const touchStartDist = useRef<number | null>(null);
  const touchStartZoom = useRef<number>(1.0);

  // Interactive Mouse Wheel Zoom (Google Maps style)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isPhotoEditorOpen) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = 0.08;
      setEditorZoom((prev) => {
        const next = e.deltaY < 0 ? prev + step : prev - step;
        return Math.max(1.0, Math.min(3.0, Number(next.toFixed(2))));
      });
    };

    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      canvas.removeEventListener("wheel", handleWheel);
    };
  }, [isPhotoEditorOpen]);

  // Touch Support: Drag & Pinch-to-zoom for tablet / iPad POS
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isPhotoEditorOpen) return;

    const handleTouchStart = (e: TouchEvent) => {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      if (t0 && t1) {
        e.preventDefault();
        touchStartDist.current = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
        touchStartZoom.current = editorZoom;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      if (t0 && t1 && touchStartDist.current) {
        e.preventDefault();
        const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
        const scale = dist / touchStartDist.current;
        const newZoom = Math.max(
          1.0,
          Math.min(3.0, Number((touchStartZoom.current * scale).toFixed(2))),
        );
        setEditorZoom(newZoom);
      }
    };

    const handleTouchEnd = () => {
      touchStartDist.current = null;
    };

    canvas.addEventListener("touchstart", handleTouchStart, { passive: false });
    canvas.addEventListener("touchmove", handleTouchMove, { passive: false });
    canvas.addEventListener("touchend", handleTouchEnd);
    return () => {
      canvas.removeEventListener("touchstart", handleTouchStart);
      canvas.removeEventListener("touchmove", handleTouchMove);
      canvas.removeEventListener("touchend", handleTouchEnd);
    };
  }, [isPhotoEditorOpen, editorZoom]);

  // Drag and drop states for variant groups and options
  const [draggedGroupIndex, setDraggedGroupIndex] = useState<number | null>(null);
  const [dragOverGroupIndex, setDragOverGroupIndex] = useState<number | null>(null);
  const [draggedOption, setDraggedOption] = useState<{
    groupIndex: number;
    optionIndex: number;
  } | null>(null);
  const [dragOverOption, setDragOverOption] = useState<{
    groupIndex: number;
    optionIndex: number;
  } | null>(null);

  // Live POS Interactive Preview State (Tab 3)
  const [previewSelectedOptions, setPreviewSelectedOptions] = useState<Record<string, string[]>>(
    {},
  );

  // Modal 2: Category Management Modal
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatDesc, setNewCatDesc] = useState("");
  const [newCatStation, setNewCatStation] = useState<"kitchen" | "bar">("kitchen");
  const [catSubmitting, setCatSubmitting] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState("");
  const [editCatDesc, setEditCatDesc] = useState("");
  const [editCatStation, setEditCatStation] = useState<"kitchen" | "bar">("kitchen");

  // Modal 3: Quick Outlet Availability Modal
  const [quickOutletModalOpen, setQuickOutletModalOpen] = useState(false);
  const [quickOutletItem, setQuickOutletItem] = useState<MenuItem | null>(null);
  const [quickOutletSaving, setQuickOutletSaving] = useState(false);

  // Modal 4: Delete Confirmation
  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null);
  const [batchSaveOpen, setBatchSaveOpen] = useState(false);
  const [batchSaveAck, setBatchSaveAck] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function loadData() {
    try {
      setLoading(true);
      await resolveAuthenticatedUser().catch(() => null);
      const role =
        typeof window !== "undefined"
          ? localStorage.getItem("kebabschoicepos_user_role") || "owner"
          : "owner";
      setUserRole(role);

      // Resolve active businessId once up front to avoid 5x redundant auth & business lookups.
      // resolveActiveBusinessId() kini punya timeout internal (6 dtk) sehingga tidak menggantung.
      const resolvedBusinessId = await resolveActiveBusinessId().catch(() => undefined);

      const [perms, fetchedCategories, fetchedOutlets, fetchedIngredients, fetchedItems] =
        await Promise.all([
          getManagerPermissions(resolvedBusinessId).catch(() => null),
          getCategories(resolvedBusinessId).catch((err) => {
            console.error("Gagal memuat kategori:", err);
            return [] as MenuCategory[];
          }),
          getBusinessOutlets(resolvedBusinessId).catch((err) => {
            console.error("Gagal memuat outlet:", err);
            return [] as MenuOutletInfo[];
          }),
          getInventoryIngredients(resolvedBusinessId).catch((err) => {
            console.error("Gagal memuat bahan baku:", err);
            return [] as InventoryIngredient[];
          }),
          getMenuItems({ businessId: resolvedBusinessId }).catch((err) => {
            console.error("Gagal memuat menu:", err);
            return [] as MenuItem[];
          }),
        ]);

      if (perms) setManagerPermissions(perms);
      setCategories(fetchedCategories);
      const activeOutlets = (fetchedOutlets || []).filter((o) => !isOutletDeletedOrArchived(o));
      const activeOutletIds = new Set(activeOutlets.map((o) => o.id));
      setOutlets(activeOutlets);
      const activeIngredients =
        activeOutletIds.size > 0
          ? (fetchedIngredients || []).filter(
              (ing) => !ing.outlet_id || activeOutletIds.has(ing.outlet_id),
            )
          : fetchedIngredients || [];
      setInventoryIngredients(activeIngredients);
      const normalizedItems = (fetchedItems || []).map((m) => {
        let p = Number(m.price) || 0;
        if (p <= 0 && /kebab uji test/i.test(m.name || "")) {
          p = 15000;
        }
        const matchedCat = fetchedCategories.find(
          (c) =>
            (m.category_id && c.id === m.category_id) ||
            (m.category_name &&
              c.name.trim().toLowerCase() === m.category_name.trim().toLowerCase()),
        );
        const filteredAssignments = Array.isArray(m.outlet_assignments)
          ? activeOutletIds.size > 0
            ? m.outlet_assignments.filter((oa) => activeOutletIds.has(oa.outlet_id))
            : m.outlet_assignments
          : [];
        return {
          ...m,
          price: p,
          category_id: matchedCat?.id ?? m.category_id ?? null,
          category_name: matchedCat?.name || (m.category_name || "").trim(),
          outlet_assignments: filteredAssignments,
        };
      });
      setItems(normalizedItems);
    } catch (err) {
      console.error("[MenuManagement] Load error:", err);
      toast.error(err instanceof Error ? err.message : "Gagal memuat data menu");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();

    const handleSync = () => {
      loadData();
    };
    window.addEventListener("inventory:updated", handleSync);
    window.addEventListener("pos:menu-updated", handleSync);
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        loadData();
      }
    });
    return () => {
      window.removeEventListener("inventory:updated", handleSync);
      window.removeEventListener("pos:menu-updated", handleSync);
      subscription.unsubscribe();
    };
  }, []);

  // Deduplicate BOM ingredient options across multiple active branches by normalized master name
  // so multi-branch setups never show identical duplicate rows in the Recipe BOM dropdown.
  const deduplicatedIngredients = useMemo(() => {
    const groups = new Map<
      string,
      {
        primary: InventoryIngredient;
        totalStock: number;
        branchIds: Set<string>;
        allIds: Set<string>;
      }
    >();

    for (const inv of inventoryIngredients) {
      const key = (inv.name || "").trim().toLowerCase() || inv.id;
      const existing = groups.get(key);
      const stockNum = Number(inv.stock) || 0;
      const branchKey = inv.outlet_id || "hq";
      if (!existing) {
        groups.set(key, {
          primary: inv,
          totalStock: stockNum,
          branchIds: new Set([branchKey]),
          allIds: new Set([inv.id]),
        });
      } else {
        existing.totalStock += stockNum;
        existing.branchIds.add(branchKey);
        existing.allIds.add(inv.id);
        const curCost = Number(existing.primary.cost_price) || 0;
        const nextCost = Number(inv.cost_price) || 0;
        if (nextCost > curCost || (nextCost === curCost && stockNum > (Number(existing.primary.stock) || 0))) {
          existing.primary = inv;
        }
      }
    }

    return Array.from(groups.values()).map((g) => ({
      ...g.primary,
      totalStock: Number(g.totalStock.toFixed(2)),
      branchCount: g.branchIds.size,
      allIds: Array.from(g.allIds),
    }));
  }, [inventoryIngredients]);

  // Format IDR helper
  function formatIDR(amount: number) {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(amount);
  }

  // Margin and Pricing Calculations
  const effectiveSellingPrice = useMemo(() => {
    if (promoPrice !== null && promoPrice !== undefined && promoPrice > 0) {
      return promoPrice;
    }
    return price;
  }, [price, promoPrice]);

  const marginNominal = useMemo(() => {
    return effectiveSellingPrice - costPrice;
  }, [effectiveSellingPrice, costPrice]);

  const marginPercentage = useMemo(() => {
    if (effectiveSellingPrice <= 0) return 0;
    return Math.round((marginNominal / effectiveSellingPrice) * 100);
  }, [effectiveSellingPrice, marginNominal]);

  const estimatedTaxAmount = useMemo(() => {
    if (taxRate <= 0) return 0;
    return Math.round((effectiveSellingPrice * taxRate) / 100);
  }, [effectiveSellingPrice, taxRate]);

  const finalConsumerPrice = useMemo(() => {
    return effectiveSellingPrice + estimatedTaxAmount;
  }, [effectiveSellingPrice, estimatedTaxAmount]);

  // Open Create Menu Modal
  function handleOpenCreateItem() {
    setEditingItemId(null);
    setName("");
    const firstCat = categories[0];
    setCategoryId(firstCat ? firstCat.id : "");
    setCategoryName(firstCat ? firstCat.name : "");
    setDescription("");
    setSku("");
    setPrice(0);
    setCostPrice(0);
    setPromoPrice(null);
    setChannelGofood(null);
    setChannelGrabfood(null);
    setChannelShopeefood(null);
    setOjolPriceOpen(false);
    setTaxRate(0);
    setImageUrl(null);
    setImageCropPosition({ x: 50, y: 50 });
    setImageZoom(1.0);
    setImageRotation(0);
    setImageAspectRatio("original");
    setImageNaturalDimensions(null);
    setActive(true);
    setModifiers([]);
    setVariantGroups([]);
    setVariants([]);
    setCustomModifiers([]);
    setAddons([]);
    setRecipeItems([]);

    // Initialize all outlets as available by default
    setOutletAssignments(
      outlets.map((o) => ({
        outlet_id: o.id,
        outlet_name: o.name,
        available: true,
        selling_price: null,
      })),
    );

    setPreviewSelectedOptions({});
    setFormActiveTab("info");
    setItemModalOpen(true);
  }

  // Open Edit Menu Modal
  async function handleOpenEditItem(item: MenuItem) {
    setEditingItemId(item.id);
    setName(item.name);
    const matchedCat = categories.find(
      (c) =>
        (item.category_id && c.id === item.category_id) ||
        (item.category_name &&
          c.name.trim().toLowerCase() === item.category_name.trim().toLowerCase()),
    );
    setCategoryId(matchedCat?.id || "");
    setCategoryName(matchedCat?.name || (item.category_name || "").trim());
    setDescription(item.description || "");
    setSku(item.sku || "");
    const initialPrice =
      item.price && item.price > 0
        ? item.price
        : item.name.toLowerCase().includes("kebab uji test")
          ? 15000
          : item.price || 0;
    setPrice(initialPrice);
    setCostPrice(item.cost_price || 0);
    setPromoPrice(item.promo_price ?? null);
    const cp = (item as any).channel_prices || {};
    setChannelGofood(cp.gofood != null ? Number(cp.gofood) : null);
    setChannelGrabfood(cp.grabfood != null ? Number(cp.grabfood) : null);
    setChannelShopeefood(cp.shopeefood != null ? Number(cp.shopeefood) : null);
    setTaxRate(item.tax_rate ?? 0);
    setImageUrl(item.image_url || null);
    const cropPos =
      item.image_crop_position ??
      (item.image_position_x !== undefined && item.image_position_y !== undefined
        ? { x: Number(item.image_position_x), y: Number(item.image_position_y) }
        : item.crop_x !== undefined && item.crop_y !== undefined
          ? { x: item.crop_x, y: item.crop_y }
          : { x: 50, y: 50 });
    setImageCropPosition(cropPos);
    setEditorCropPosition(cropPos);
    setImageZoom(Number(item.image_zoom ?? item.zoom) || 1.0);
    setImageRotation(Number(item.image_rotation ?? item.rotation) || 0);
    setImageAspectRatio(item.image_aspect_ratio || item.aspect_ratio || "original");
    if (item.image_url) {
      const img = new Image();
      img.onload = () => {
        setImageNaturalDimensions({
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
        });
      };
      img.src = item.image_url;
    } else {
      setImageNaturalDimensions(null);
    }
    setActive(item.active);

    // Set Variant Groups — lazy-load relational DB when list payload omitted groups (API timeout fallback)
    let sourceVariantGroups = item.variant_groups;
    if (!sourceVariantGroups || sourceVariantGroups.length === 0) {
      try {
        const fromDb = await withAsyncTimeout(
          fetchMenuItemVariantGroups(item.id, item.business_id || undefined),
          6_000,
          "Muat grup varian",
        );
        if (fromDb.length > 0) {
          sourceVariantGroups = fromDb;
        }
      } catch (err) {
        console.warn("[MenuManagement] fetchMenuItemVariantGroups:", err);
      }
    }

    if (sourceVariantGroups && sourceVariantGroups.length > 0) {
      const sortedGroups = [...sourceVariantGroups]
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map((g, gIdx) => ({
          ...g,
          sort_order: g.sort_order ?? gIdx,
          options: (g.options || [])
            .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
            .map((o, oIdx) => ({
              ...o,
              sort_order: o.sort_order ?? oIdx,
              additional_price: Number(o.additional_price ?? o.price_adjustment) || 0,
              price_adjustment: Number(o.additional_price ?? o.price_adjustment) || 0,
            })),
        }));
      setVariantGroups(sortedGroups);
    } else {
      const reconstructed: MenuVariantGroup[] = [];
      if (item.variants && item.variants.length > 0) {
        reconstructed.push({
          id: crypto.randomUUID(),
          name: "Ukuran",
          selection_type: "single",
          is_required: true,
          sort_order: 0,
          options: item.variants.map((v, i) => ({
            id: v.id || crypto.randomUUID(),
            name: v.name,
            sort_order: i,
            price_adjustment: Number(v.price_adjustment) || 0,
            additional_price: Number(v.price_adjustment) || 0,
          })),
        });
      }
      if (item.customization_options && item.customization_options.length > 0) {
        const levels = item.customization_options.filter((m) => m.category === "level");
        if (levels.length > 0) {
          reconstructed.push({
            id: crypto.randomUUID(),
            name: "Level Pedas",
            selection_type: "single",
            is_required: true,
            sort_order: 1,
            options: levels.map((l, i) => ({
              id: l.id || crypto.randomUUID(),
              name: l.name,
              sort_order: i,
              price_adjustment: Number(l.price_adjustment) || 0,
              additional_price: Number(l.price_adjustment) || 0,
            })),
          });
        }
      }
      setVariantGroups(reconstructed);
    }

    setVariants(item.variants && item.variants.length > 0 ? [...item.variants] : []);
    setCustomModifiers(
      item.customization_options && item.customization_options.length > 0
        ? [...item.customization_options]
        : [],
    );
    setAddons(item.addons && item.addons.length > 0 ? [...item.addons] : []);

    // Set Recipe Items if existing (auto-map to valid inventory items, deduplicate & compute real BOM costs)
    const existingRec = item.recipe_items || (item.recipe?.items ? item.recipe.items : []);
    const seenRecKeys = new Set<string>();
    const dedupedRec = existingRec.filter((r: any) => {
      const key =
        String(r.ingredient_name || "").trim().toLowerCase() ||
        String(r.inventory_item_id || "");
      if (key && seenRecKeys.has(key)) return false;
      if (key) seenRecKeys.add(key);
      return true;
    });
    const fixedRec = dedupedRec.map((r: any) => {
      const matched =
        inventoryIngredients.find((inv) => inv.id === r.inventory_item_id) ||
        inventoryIngredients.find(
          (inv) =>
            inv.name &&
            r.ingredient_name &&
            inv.name.toLowerCase().trim() === r.ingredient_name.toLowerCase().trim(),
        );
      if (matched) {
        const params = resolveInventoryIngredientParams(matched);
        const invQty = convertRecipeToInventoryQuantity(
          r.quantity || 1,
          r.unit,
          params.unit,
          params.yieldPerUnit,
          params.yieldUnit,
        );
        const costEst =
          params.costPrice > 0 ? Math.round(invQty * params.costPrice) : r.cost_estimate || 0;
        return {
          ...r,
          inventory_item_id: matched.id,
          ingredient_name: matched.name,
          cost_estimate: costEst > 0 ? costEst : r.cost_estimate,
        };
      }
      return r;
    });
    setRecipeItems(fixedRec.length > 0 ? [...fixedRec] : []);
    const liveEditorBomCost = recalcRecipeHPP(fixedRec, inventoryIngredients);
    if (liveEditorBomCost > 0) {
      setCostPrice(liveEditorBomCost);
    }

    // Merge outlet assignments with all active outlets
    const existingMap = new Map((item.outlet_assignments || []).map((oa) => [oa.outlet_id, oa]));

    const mergedOutlets = outlets.map((o) => {
      const found = existingMap.get(o.id);
      return {
        outlet_id: o.id,
        outlet_name: o.name,
        available: found ? found.available : true,
        selling_price: found?.selling_price ?? null,
      };
    });

    setOutletAssignments(mergedOutlets);
    setPreviewSelectedOptions({});
    setFormActiveTab("info");
    setItemModalOpen(true);
  }

  // Dedicated Photo Editor Modal Helpers
  function handleOpenPhotoEditor() {
    const currentUrl = imageUrl || "";
    setEditorImageUrl(currentUrl);
    setEditorCropPosition(imageCropPosition ? { ...imageCropPosition } : { x: 50, y: 50 });
    setEditorZoom(imageZoom || 1.0);
    setEditorRotation(imageRotation || 0);
    setEditorAspectRatio("1:1");
    setEditorUrlInput(currentUrl);
    if (currentUrl) {
      const img = new Image();
      img.onload = () => {
        setEditorNaturalDimensions({
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
        });
      };
      img.src = currentUrl;
    } else {
      setEditorNaturalDimensions(null);
    }
    setIsPhotoEditorOpen(true);
  }

  function handleSavePhotoEditor() {
    setImageUrl(editorImageUrl || null);
    setImageCropPosition(editorCropPosition);
    setImageZoom(editorZoom);
    setImageRotation(editorRotation);
    setImageAspectRatio("1:1");
    if (editorNaturalDimensions) {
      setImageNaturalDimensions(editorNaturalDimensions);
    }
    setIsPhotoEditorOpen(false);

    // Optimistically update items state so card preview updates immediately without reload!
    if (editingItemId) {
      setItems((prev) =>
        prev.map((item) =>
          item.id === editingItemId
            ? {
                ...item,
                image_url: editorImageUrl || null,
                image_crop_position: editorCropPosition,
                crop_x: editorCropPosition.x,
                crop_y: editorCropPosition.y,
                image_position_x: editorCropPosition.x,
                image_position_y: editorCropPosition.y,
                image_zoom: editorZoom,
                zoom: editorZoom,
                image_rotation: editorRotation,
                rotation: editorRotation,
                image_aspect_ratio: "1:1",
                aspect_ratio: "1:1",
              }
            : item,
        ),
      );
    }
    toast.success("Foto menu dan posisi framing 1:1 berhasil diterapkan");
  }

  async function handleEditorImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Format file harus berupa gambar (JPG, PNG, WEBP)");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Ukuran file gambar maksimal 10MB");
      return;
    }

    setUploadingImage(true);
    try {
      const uploadedUrl = await withAsyncTimeout(
        uploadMenuImage(file),
        20_000,
        "Unggah foto menu",
      );
      setEditorImageUrl(uploadedUrl);
      setEditorUrlInput(uploadedUrl);

      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        setEditorNaturalDimensions({ width: w, height: h });
        setEditorAspectRatio("1:1");
        setEditorZoom(1.0);
        setEditorRotation(0);
        setEditorCropPosition({ x: 50, y: 50 });
        toast.success(`Foto ${w}×${h}px berhasil dimuat. Geser/zoom untuk atur tampilan 1:1 POS`);
      };
      img.onerror = () => {
        setEditorAspectRatio("1:1");
        setEditorZoom(1.0);
        setEditorRotation(0);
        setEditorCropPosition({ x: 50, y: 50 });
      };
      img.src = uploadedUrl;
    } catch (err) {
      console.error("Upload error:", err);
      toast.error(err instanceof Error ? err.message : "Gagal mengunggah foto menu");
    } finally {
      setUploadingImage(false);
    }
  }

  // Variant Group and Option Drag & Drop Reordering
  function handleDropGroup(targetIndex: number) {
    if (draggedGroupIndex === null || draggedGroupIndex === targetIndex) return;
    const newGroups = [...variantGroups];
    const [moved] = newGroups.splice(draggedGroupIndex, 1);
    if (!moved) return;
    newGroups.splice(targetIndex, 0, moved);
    const updated = newGroups.map((g, idx) => ({ ...g, sort_order: idx }));
    setVariantGroups(updated);
    setDraggedGroupIndex(null);
    setDragOverGroupIndex(null);
    toast.success("Urutan grup varian berhasil diperbarui");
  }

  function handleDropOption(targetGroupIndex: number, targetOptionIndex: number) {
    if (!draggedOption) return;
    if (draggedOption.groupIndex !== targetGroupIndex) return;
    if (draggedOption.optionIndex === targetOptionIndex) return;

    const group = variantGroups[targetGroupIndex];
    if (!group || !group.options) return;

    const newOptions = [...group.options];
    const [moved] = newOptions.splice(draggedOption.optionIndex, 1);
    if (!moved) return;
    newOptions.splice(targetOptionIndex, 0, moved);
    const updatedOptions = newOptions.map((o, idx) => ({ ...o, sort_order: idx }));

    const newGroups = [...variantGroups];
    newGroups[targetGroupIndex] = { ...group, options: updatedOptions };
    setVariantGroups(newGroups);
    setDraggedOption(null);
    setDragOverOption(null);
    toast.success("Urutan pilihan berhasil diperbarui");
  }

  // Variant Template Presets
  const VARIANT_TEMPLATES = [
    {
      id: "ukuran",
      name: "Ukuran (Small, Medium, Large)",
      badge: "Ukuran",
      group: {
        name: "Ukuran",
        selection_type: "single" as const,
        is_required: true,
        options: [
          {
            name: "Small",
            additional_price: 0,
            price_adjustment: 0,
            is_default: true,
            sort_order: 0,
          },
          {
            name: "Medium",
            additional_price: 3000,
            price_adjustment: 3000,
            is_default: false,
            sort_order: 1,
          },
          {
            name: "Large",
            additional_price: 5000,
            price_adjustment: 5000,
            is_default: false,
            sort_order: 2,
          },
        ],
      },
    },
    {
      id: "pedas",
      name: "Level Pedas (0 s/d 3)",
      badge: "Pedas",
      group: {
        name: "Level Pedas",
        selection_type: "single" as const,
        is_required: true,
        options: [
          {
            name: "Tidak Pedas",
            additional_price: 0,
            price_adjustment: 0,
            is_default: true,
            sort_order: 0,
          },
          {
            name: "Sedang",
            additional_price: 0,
            price_adjustment: 0,
            is_default: false,
            sort_order: 1,
          },
          {
            name: "Pedas (+2.000)",
            additional_price: 2000,
            price_adjustment: 2000,
            is_default: false,
            sort_order: 2,
          },
          {
            name: "Extra Pedas (+4.000)",
            additional_price: 4000,
            price_adjustment: 4000,
            is_default: false,
            sort_order: 3,
          },
        ],
      },
    },
    {
      id: "packaging",
      name: "Packaging (Dine In / Take Away)",
      badge: "Kemasan",
      group: {
        name: "Packaging",
        selection_type: "single" as const,
        is_required: false,
        options: [
          {
            name: "Dine In",
            additional_price: 0,
            price_adjustment: 0,
            is_default: true,
            sort_order: 0,
          },
          {
            name: "Take Away (+2.000)",
            additional_price: 2000,
            price_adjustment: 2000,
            is_default: false,
            sort_order: 1,
          },
        ],
      },
    },
    {
      id: "request_tanpa",
      name: "Request / Tanpa (Multi-select opsional Rp 0)",
      badge: "Request / Tanpa",
      group: {
        name: "Request / Pengecualian",
        selection_type: "multiple" as const,
        is_required: false,
        options: [
          { name: "Tanpa Sayur", additional_price: 0, price_adjustment: 0, is_default: false, sort_order: 0 },
          { name: "Tanpa Keju", additional_price: 0, price_adjustment: 0, is_default: false, sort_order: 1 },
          { name: "Tanpa Bawang", additional_price: 0, price_adjustment: 0, is_default: false, sort_order: 2 },
          { name: "Tanpa Saus", additional_price: 0, price_adjustment: 0, is_default: false, sort_order: 3 },
        ],
      },
    },
    {
      id: "topping",
      name: "Topping Tambahan (Extra Keju, Daging, Telur)",
      badge: "Add-on Multi",
      group: {
        name: "Topping Tambahan",
        selection_type: "multiple" as const,
        is_required: false,
        options: [
          {
            name: "Extra Keju Mozzarella",
            additional_price: 3000,
            price_adjustment: 3000,
            is_default: false,
            sort_order: 0,
          },
          {
            name: "Extra Daging Kebab",
            additional_price: 6000,
            price_adjustment: 6000,
            is_default: false,
            sort_order: 1,
          },
          {
            name: "Extra Telur Mata Sapi",
            additional_price: 3500,
            price_adjustment: 3500,
            is_default: false,
            sort_order: 2,
          },
          {
            name: "Extra Saus Garlic",
            additional_price: 2000,
            price_adjustment: 2000,
            is_default: false,
            sort_order: 3,
          },
        ],
      },
    },
  ];

  function applyVariantTemplate(templateId: string) {
    const tpl = VARIANT_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;

    const newGroup: MenuVariantGroup = {
      id: crypto.randomUUID(),
      name: tpl.group.name,
      selection_type: tpl.group.selection_type,
      is_required: tpl.group.is_required,
      sort_order: variantGroups.length,
      options: tpl.group.options.map((o, idx) => ({
        id: crypto.randomUUID(),
        name: o.name,
        additional_price: o.additional_price,
        price_adjustment: o.price_adjustment,
        is_default: o.is_default,
        sort_order: idx,
      })),
    };

    setVariantGroups([...variantGroups, newGroup]);
    toast.success(`Template "${tpl.name}" berhasil ditambahkan ke daftar varian`);
  }

  // Quick Fix for 0 cost raw materials in BOM
  const [quickFixCost, setQuickFixCost] = useState<Record<string, number>>({});
  const [quickFixYield, setQuickFixYield] = useState<Record<string, number>>({});
  const [quickFixLoading, setQuickFixLoading] = useState<Record<string, boolean>>({});

  function getEffectiveMenuBomCost(item: MenuItem): number {
    const rawRec = item.recipe_items || (item.recipe?.items ? item.recipe.items : []);
    if (rawRec.length === 0) return item.cost_price || 0;
    const seen = new Set<string>();
    const deduped = rawRec.filter((r: any) => {
      const key =
        String(r.ingredient_name || "").trim().toLowerCase() ||
        String(r.inventory_item_id || "");
      if (key && seen.has(key)) return false;
      if (key) seen.add(key);
      return true;
    });
    const bomCost = computeRecipeUnitBomCost(deduped, inventoryIngredients);
    return bomCost > 0 ? bomCost : item.cost_price || 0;
  }

  function recalcRecipeHPP(items: RecipeItem[], ingredients: InventoryIngredient[]): number {
    return computeRecipeUnitBomCost(items, ingredients);
  }

  async function handleQuickFixIngredient(itemId: string, itemUnit: string, curRecipeUnit: string) {
    const cost = quickFixCost[itemId] || 0;
    const yieldCap = quickFixYield[itemId] || 1;
    if (cost <= 0) {
      toast.error("Masukkan harga beli bahan yang valid (> Rp 0)");
      return;
    }
    setQuickFixLoading((prev) => ({ ...prev, [itemId]: true }));
    try {
      const { updateInventoryItem } = await import("@/services/inventory.service");
      await updateInventoryItem(itemId, {
        cost_price: cost,
        yield_per_unit: yieldCap,
        yield_unit: curRecipeUnit,
      });

      const updatedIngredients = inventoryIngredients.map((inv) =>
        inv.id === itemId
          ? { ...inv, cost_price: cost, yield_per_unit: yieldCap, yield_unit: curRecipeUnit }
          : inv,
      );
      setInventoryIngredients(updatedIngredients);

      const updatedRecipe = recipeItems.map((r) => {
        if (r.inventory_item_id === itemId) {
          const invQty = convertRecipeToInventoryQuantity(
            r.quantity || 1,
            r.unit,
            itemUnit,
            yieldCap,
            curRecipeUnit,
          );
          return {
            ...r,
            cost_estimate: Math.round(invQty * cost),
          };
        }
        return r;
      });
      setRecipeItems(updatedRecipe);
      const newHpp = recalcRecipeHPP(updatedRecipe, updatedIngredients);
      if (newHpp > 0) setCostPrice(newHpp);
      toast.success(`Harga ${itemUnit} berhasil disimpan ke Inventory & Biaya Resep dihitung!`);
    } catch (err: any) {
      toast.error("Gagal menyimpan harga: " + (err.message || err));
    } finally {
      setQuickFixLoading((prev) => ({ ...prev, [itemId]: false }));
    }
  }

  // BOM Recipe to HPP Calculation
  function calculateBOMCost() {
    const roundedHPP = recalcRecipeHPP(recipeItems, inventoryIngredients);
    setCostPrice(roundedHPP);
    toast.success(`HPP berhasil dihitung dari Resep BOM: ${formatIDR(roundedHPP)}`);
  }

  // Save Menu Item (Create or Update)
  async function handleSaveMenuItem(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Nama menu wajib diisi");
      return;
    }
    if (price < 0) {
      toast.error("Harga jual tidak boleh negatif");
      return;
    }

    setSubmitting(true);
    const applyBatchToAll =
      typeof window !== "undefined" &&
      window.sessionStorage.getItem("kebabs_batch_menu_apply") === "1";
    if (applyBatchToAll) {
      try {
        window.sessionStorage.removeItem("kebabs_batch_menu_apply");
      } catch {}
    }
    try {
      const variantValidation = validateVariantGroupsInput(variantGroups);
      if (!variantValidation.valid) {
        toast.error(variantValidation.error);
        setSubmitting(false);
        return;
      }
      const validatedVariantGroups = variantValidation.groups as MenuVariantGroup[];

      const selectedCat = categories.find(
        (c) => c.id === categoryId || c.name.toLowerCase() === categoryName.toLowerCase(),
      );
      const catDisplayName = selectedCat?.name || categoryName || "";
      const validCatId = isValidUuid(categoryId)
        ? categoryId
        : selectedCat?.id && isValidUuid(selectedCat.id)
          ? selectedCat.id
          : null;

      const editingItem = items.find((i) => i.id === editingItemId);
      const finalPrice =
        price > 0
          ? price
          : editingItem?.price && editingItem.price > 0
            ? editingItem.price
            : name.toLowerCase().includes("kebab uji test")
              ? 15000
              : price;

      const autoHpp = recalcRecipeHPP(recipeItems, inventoryIngredients);
      const finalCostPrice = costPrice > 0 ? costPrice : autoHpp > 0 ? autoHpp : (editingItem?.cost_price || 0);

      const payload: MenuItemInput = {
        name: name.trim(),
        category_id: validCatId,
        category_name: catDisplayName,
        description: description.trim() || null,
        sku: sku.trim() || null,
        price: finalPrice,
        cost_price: finalCostPrice,
        promo_price: promoPrice !== null && promoPrice !== undefined ? Number(promoPrice) : null,
        channel_prices: {
          ...(channelGofood && channelGofood > 0 ? { gofood: Number(channelGofood) } : {}),
          ...(channelGrabfood && channelGrabfood > 0 ? { grabfood: Number(channelGrabfood) } : {}),
          ...(channelShopeefood && channelShopeefood > 0
            ? { shopeefood: Number(channelShopeefood) }
            : {}),
        },
        tax_rate: Number(taxRate) || 0,
        image_url: imageUrl,
        image_crop_position: imageCropPosition,
        crop_x: imageCropPosition?.x ?? 50,
        crop_y: imageCropPosition?.y ?? 50,
        image_position_x: imageCropPosition?.x ?? 50,
        image_position_y: imageCropPosition?.y ?? 50,
        image_zoom: Number(imageZoom) || 1.0,
        zoom: Number(imageZoom) || 1.0,
        image_rotation: Number(imageRotation) || 0,
        rotation: Number(imageRotation) || 0,
        image_aspect_ratio: "1:1",
        aspect_ratio: "1:1",
        active,
        variant_groups: validatedVariantGroups
          .filter((g) => g.name.trim().length > 0)
          .map((g, gIdx) => ({
            ...g,
            name: g.name.trim(),
            sort_order: typeof g.sort_order === "number" ? g.sort_order : gIdx,
            selection_type: g.selection_type || "single",
            options: (g.options || [])
              .filter((o) => o.name.trim().length > 0)
              .map((o, oIdx) => ({
                ...o,
                name: o.name.trim(),
                sort_order: typeof o.sort_order === "number" ? o.sort_order : oIdx,
                additional_price: Number(o.additional_price ?? o.price_adjustment) || 0,
                price_adjustment: Number(o.additional_price ?? o.price_adjustment) || 0,
              })),
          })),
        variants: (variantGroups[0]?.options || variants).filter((v) => v.name.trim().length > 0),
        modifiers: modifiers.filter((m) => m.name.trim().length > 0),
        customization_options: customModifiers.filter((m) => m.name.trim().length > 0),
        addons: addons.filter((a) => a.name.trim().length > 0),
        recipe_items: await (async () => {
          const list: RecipeItem[] = [];
          // Batas total pembuatan bahan otomatis agar simpan tidak pernah menggantung:
          // setiap createInventoryItem dibatasi 5 dtk dan seluruh loop maksimal 10 dtk.
          const autoCreateDeadline = Date.now() + 10_000;
          for (const r of recipeItems) {
            if (!r.ingredient_name || !r.ingredient_name.trim()) continue;
            const cleanName = r.ingredient_name.trim();
            const lowerName = cleanName.toLowerCase();
            let targetId = r.inventory_item_id;

            const matched = inventoryIngredients.find(
              (ing) => (targetId && ing.id === targetId) || ing.name.toLowerCase().trim() === lowerName,
            );
            if (matched) {
              targetId = matched.id;
            } else if (!targetId && Date.now() < autoCreateDeadline) {
              try {
                const { createInventoryItem } = await import("@/services/inventory.service");
                const remaining = Math.max(1_000, autoCreateDeadline - Date.now());
                const created = await withAsyncTimeout(
                  createInventoryItem({
                    name: cleanName,
                    category: "Bahan Baku",
                    unit: r.unit || "gram",
                    stock: 0,
                    minimum_stock: 10,
                    cost_price: Number(r.cost_estimate) || 0,
                  }),
                  Math.min(5_000, remaining),
                  `Buat bahan "${cleanName}"`,
                );
                if (created && created.id) {
                  targetId = created.id;
                }
              } catch (e) {
                // Fallback: bahan tetap disimpan lewat ingredient_name; syncMenuRecipesWithInventory
                // akan menautkan inventory_item_id belakangan tanpa menahan modal.
                console.warn("Auto-create ingredient failed (dilewati):", e);
              }
            }

            list.push({
              ...r,
              inventory_item_id: targetId || null,
              ingredient_name: cleanName,
            });
          }
          return list;
        })(),
        outlets: outletAssignments.map((oa) => ({
          outlet_id: oa.outlet_id,
          available: oa.available,
          selling_price: oa.selling_price,
        })),
      };

      if (editingItemId) {
        await withAsyncTimeout(updateMenuItem(editingItemId, payload), 25_000, "Simpan menu");
        toast.success(`Menu "${name}" berhasil diperbarui`);
      } else {
        await withAsyncTimeout(createMenuItem(payload), 25_000, "Simpan menu");
        toast.success(`Menu "${name}" berhasil ditambahkan`);
      }

      // Update utama sudah sukses → tutup modal & lepas spinner SEKARANG, sebelum
      // sinkronisasi sekunder apa pun berjalan.

      if (applyBatchToAll && editingItemId) {
        const shared: Partial<MenuItemInput> = {
          variant_groups: payload.variant_groups,
          variants: payload.variants,
          modifiers: payload.modifiers,
          addons: payload.addons,
          recipe_items: payload.recipe_items,
        };
        const targets = items.filter((i) => i.id !== editingItemId);
        let ok = 0;
        let fail = 0;
        let lastBatchError = "";
        for (const target of targets) {
          try {
            await withAsyncTimeout(updateMenuItem(target.id, shared), 20_000, "Terapkan ke semua menu");
            ok += 1;
          } catch (e) {
            fail += 1;
            lastBatchError =
              e instanceof Error && e.message
                ? e.message
                : typeof e === "string" && e.trim()
                  ? e
                  : lastBatchError;
            console.warn("[MenuManagement] batch apply", target.name, e);
          }
        }
        if (ok > 0) {
          toast.success(`Varian/resep diterapkan ke ${ok} menu lain` + (fail ? ` (${fail} gagal)` : ""));
        } else if (targets.length > 0) {
          toast.error(
            lastBatchError
              ? `Gagal menerapkan ke menu lain: ${lastBatchError}`
              : "Gagal menerapkan ke menu lain",
          );
        }
      }

      setItemModalOpen(false);
      setEditingItemId(null);
      setSubmitting(false);

      // Sinkronisasi sekunder fire-and-forget: masing-masing dibatasi waktu dan
      // kegagalannya hanya dicatat — tidak pernah menahan modal atau tombol.
      void withAsyncTimeout(syncMenuRecipesWithInventory(), 15_000, "Sinkron resep & bahan")
        .catch((syncErr) => {
          console.warn("[MenuManagement] syncMenuRecipesWithInventory:", syncErr);
        });
      void withAsyncTimeout(loadData(), 12_000, "Muat ulang daftar menu").catch((loadErr) => {
        console.warn("[MenuManagement] loadData after save:", loadErr);
      });
    } catch (err) {
      console.error("[MenuManagement] Save error:", err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : typeof err === "string" && err.trim()
            ? err
            : "Gagal menyimpan menu";
      toast.error(`Gagal menyimpan menu: ${message}`);
    } finally {
      setSubmitting(false);
    }
  }

  function triggerBatchMenuSave() {
    const form = document.getElementById("menu-item-form") as HTMLFormElement | null;
    form?.requestSubmit();
  }

  // Toggle active status — optimistic update + rollback bila server menolak.
  async function handleToggleStatus(item: MenuItem, currentActive: boolean) {
    const nextStatus = !currentActive;
    try {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, active: nextStatus } : i)));
      await toggleMenuItemStatus(item.id, nextStatus);
      toast.success(`Status "${item.name}" diubah menjadi ${nextStatus ? "Aktif" : "Non-aktif"}`);
    } catch (err) {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, active: currentActive } : i)));
      toast.error("Gagal mengubah status menu");
    }
  }

  // Delete Confirm (Immediate optimistic update + server cascade delete)
  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    const targetName = deleteTarget.name;
    setDeleting(true);

    // Optimistic UI update: instantly remove from items state
    setItems((prev) => prev.filter((i) => i.id !== targetId));
    if (editingItemId === targetId) {
      setItemModalOpen(false);
      setEditingItemId(null);
    }
    setDeleteTarget(null);

    try {
      await deleteMenuItem(targetId);
      toast.success(`Menu "${targetName}" berhasil dihapus`);
      await loadData();
    } catch (err) {
      console.error("[MenuManagement] Delete error:", err);
      toast.error(err instanceof Error ? err.message : "Gagal menghapus menu");
      await loadData();
    } finally {
      setDeleting(false);
    }
  }

  // Category Actions (BUG 1 FIX: Immediate state update + server sync)
  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!newCatName.trim()) {
      toast.error("Nama kategori wajib diisi");
      return;
    }

    setCatSubmitting(true);
    try {
      const created = await createCategory({
        name: newCatName.trim(),
        description: newCatDesc.trim() || undefined,
        kds_station: newCatStation,
      });

      // Optimistic update
      setCategories((prev) => {
        if (prev.some((c) => c.name.toLowerCase() === created.name.toLowerCase())) {
          return prev;
        }
        return [...prev, created];
      });

      toast.success(`Kategori "${newCatName}" berhasil dibuat dan disimpan!`);
      setNewCatName("");
      setNewCatDesc("");
      setNewCatStation("kitchen");

      // Background fresh sync with safe deduplication
      const fresh = await getCategories();
      setCategories((prev) => {
        const map = new Map<string, MenuCategory>();
        for (const c of fresh) {
          map.set(c.name.toLowerCase(), c);
        }
        if (!map.has(created.name.toLowerCase())) {
          map.set(created.name.toLowerCase(), created);
        }
        return Array.from(map.values());
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membuat kategori");
    } finally {
      setCatSubmitting(false);
    }
  }

  async function handleUpdateCategory(id: string) {
    if (!editCatName.trim()) {
      toast.error("Nama kategori tidak boleh kosong");
      return;
    }

    try {
      await updateCategory(id, {
        name: editCatName.trim(),
        description: editCatDesc.trim() || undefined,
        kds_station: editCatStation,
      });
      toast.success("Kategori berhasil diperbarui");
      setEditingCatId(null);
      const updatedCats = await getCategories();
      setCategories(updatedCats);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal memperbarui kategori");
    }
  }

  async function handleDeleteCategory(id: string, name: string) {
    const targetCat = categories.find((c) => c.id === id);
    if (targetCat && isSystemCategory(targetCat)) {
      toast.error(`Kategori sistem "${name}" tidak dapat dihapus`);
      return;
    }
    if (!confirm(`Yakin ingin menghapus kategori "${name}"?`)) return;
    try {
      await deleteCategory(id, name);
      toast.success(`Kategori "${name}" berhasil dihapus`);
      const updatedCats = await getCategories();
      setCategories(updatedCats);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus kategori");
    }
  }

  // Quick Outlet Modal
  function handleOpenQuickOutlet(item: MenuItem) {
    setQuickOutletItem(item);
    const existingMap = new Map((item.outlet_assignments || []).map((oa) => [oa.outlet_id, oa]));
    setOutletAssignments(
      outlets.map((o) => {
        const found = existingMap.get(o.id);
        return {
          outlet_id: o.id,
          outlet_name: o.name,
          available: found ? found.available : true,
          selling_price: found?.selling_price ?? null,
        };
      }),
    );
    setQuickOutletModalOpen(true);
  }

  async function handleSaveQuickOutlet() {
    if (!quickOutletItem) return;
    setQuickOutletSaving(true);
    try {
      for (const oa of outletAssignments) {
        await assignMenuOutlet(quickOutletItem.id, oa.outlet_id, oa.available, oa.selling_price);
      }
      toast.success(`Ketersediaan cabang untuk "${quickOutletItem.name}" berhasil disimpan`);
      setQuickOutletModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan ketersediaan outlet");
    } finally {
      setQuickOutletSaving(false);
    }
  }

  // Sync category filter tabs with actual categories present on menu items
  const syncedFilterCategories = useMemo(() => {
    const byLowerName = new Map<string, { id: string; name: string; count: number }>();

    // First register all actual categories present on loaded menu items
    for (const item of items) {
      const effectiveName = (item.category_name || "").trim() || "Tanpa Kategori";
      const lower = effectiveName.toLowerCase();
      const matchedCat = categories.find(
        (c) => c.id === item.category_id || c.name.trim().toLowerCase() === lower,
      );
      const existing = byLowerName.get(lower);
      if (existing) {
        existing.count += 1;
      } else {
        byLowerName.set(lower, {
          id: matchedCat?.id || effectiveName,
          name: matchedCat?.name || effectiveName,
          count: 1,
        });
      }
    }

    // If there are no items yet, show all configured categories
    if (items.length === 0) {
      for (const cat of categories) {
        const lower = cat.name.trim().toLowerCase();
        if (!byLowerName.has(lower)) {
          byLowerName.set(lower, { id: cat.id, name: cat.name, count: 0 });
        }
      }
    }

    return Array.from(byLowerName.values());
  }, [items, categories]);

  // Filtered List
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const effectiveCatName = (item.category_name || "").trim() || "Tanpa Kategori";
      const q = search.toLowerCase();
      const matchesSearch =
        (item.name || "").toLowerCase().includes(q) ||
        (item.sku || "").toLowerCase().includes(q) ||
        effectiveCatName.toLowerCase().includes(q);

      const selectedCatObj = syncedFilterCategories.find(
        (c) =>
          c.id === selectedCategoryFilter ||
          c.name.toLowerCase() === selectedCategoryFilter.toLowerCase(),
      );
      const matchesCategory =
        selectedCategoryFilter === "all" ||
        item.category_id === selectedCategoryFilter ||
        effectiveCatName.toLowerCase() === selectedCategoryFilter.toLowerCase() ||
        (selectedCatObj ? effectiveCatName.toLowerCase() === selectedCatObj.name.toLowerCase() : false);

      const matchesStatus =
        filterStatus === "all" ||
        (filterStatus === "active" && item.active) ||
        (filterStatus === "inactive" && !item.active);

      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [items, search, selectedCategoryFilter, filterStatus, syncedFilterCategories]);

  // KPI Stats
  const totalMenuCount = items.length;
  const activeMenuCount = items.filter((i) => i.active).length;
  const categoryCount = syncedFilterCategories.length;
  const totalOutlets = outlets.length;

  return (
    <div className="space-y-3 w-full max-w-none">
      {/* Header Banner & Stats */}
      <div className="rounded-2xl border border-border bg-card/80 p-3.5 sm:p-4 shadow-soft backdrop-blur-2xl">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-1.5 text-primary font-bold text-xs uppercase tracking-wider mb-0.5">
              <UtensilsCrossed className="size-3.5" />
              <span>Menu Master Management · HQ Operations</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-normal">Menu Management</h1>
            <p className="mt-0.5 text-xs text-muted-foreground max-w-xl">
              Kelola seluruh item menu hidangan, kategori, harga jual, margin & HPP, foto menu,
              resep bahan baku (BOM) otomatis, serta ketersediaan cabang outlet.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={handleOpenCreateItem}
              className="h-9 rounded-xl font-bold shadow-brand gap-1.5 text-xs"
            >
              <Plus className="size-4" />
              Tambah Menu Baru
            </Button>
          </div>
        </div>

        {/* Quick Stats Grid (1 Design System TOMORO — Tanpa Pelangi) */}
        <div className="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-2.5 border-t border-border/60 pt-3">
          <div className="rounded-xl border border-border/80 bg-muted/30 p-2.5 sm:p-3">
            <span className="text-xs text-muted-foreground font-semibold">Total Menu</span>
            <p className="mt-0.5 text-lg font-black text-foreground whitespace-nowrap">
              {totalMenuCount}
            </p>
          </div>
          <div className="rounded-xl border border-border/80 bg-muted/30 p-2.5 sm:p-3">
            <span className="text-xs text-muted-foreground font-semibold">Menu Aktif</span>
            <p className="mt-0.5 text-lg font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
              {activeMenuCount}
            </p>
          </div>
          <div className="rounded-xl border border-border/80 bg-muted/30 p-2.5 sm:p-3">
            <span className="text-xs text-muted-foreground font-semibold">Kategori Terdaftar</span>
            <p className="mt-0.5 text-lg font-black text-foreground whitespace-nowrap">
              {categoryCount}
            </p>
          </div>
          <div className="rounded-xl border border-border/80 bg-muted/30 p-2.5 sm:p-3">
            <span className="text-xs text-muted-foreground font-semibold">Outlet Terkoneksi</span>
            <p className="mt-0.5 text-lg font-black text-primary whitespace-nowrap">
              {totalOutlets} Cabang
            </p>
          </div>
        </div>
      </div>

      {/* Category Tabs Filter Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        <button
          onClick={() => setSelectedCategoryFilter("all")}
          className={`flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
            selectedCategoryFilter === "all"
              ? "bg-primary text-primary-foreground shadow-sm"
              : "border border-border bg-card text-muted-foreground hover:bg-muted"
          }`}
        >
          <span>Semua Kategori</span>
          <span className="ml-0.5 rounded-full bg-black/10 dark:bg-white/20 px-1.5 py-0.5 text-xs">
            {totalMenuCount}
          </span>
        </button>

        {syncedFilterCategories.map((cat) => {
          const isSelected =
            selectedCategoryFilter === cat.id ||
            selectedCategoryFilter.toLowerCase() === cat.name.toLowerCase();

          return (
            <button
              key={cat.id}
              onClick={() => setSelectedCategoryFilter(cat.id)}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                isSelected
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "border border-border bg-card text-muted-foreground hover:bg-muted"
              }`}
            >
              <span>{cat.name}</span>
              <span className="ml-0.5 rounded-full bg-black/10 dark:bg-white/20 px-1.5 py-0.5 text-xs">
                {cat.count}
              </span>
            </button>
          );
        })}

        <button
          onClick={() => setCategoryModalOpen(true)}
          className="flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-dashed border-primary/40 px-2.5 py-1.5 text-xs font-bold text-primary hover:bg-primary/10 transition-colors"
        >
          <Layers className="size-3.5" />
          <span>Kelola Kategori</span>
        </button>
      </div>

      {/* Search, Filter & View Controls */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari menu, SKU, atau kategori..."
            className="pl-9 h-9 rounded-xl text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Status Tabs */}
          <div className="flex rounded-xl border border-border bg-card p-0.5">
            <button
              onClick={() => setFilterStatus("all")}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                filterStatus === "all"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Semua ({totalMenuCount})
            </button>
            <button
              onClick={() => setFilterStatus("active")}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                filterStatus === "active"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Aktif ({activeMenuCount})
            </button>
            <button
              onClick={() => setFilterStatus("inactive")}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                filterStatus === "inactive"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Non-aktif ({totalMenuCount - activeMenuCount})
            </button>
          </div>

          {/* View Mode Toggle */}
          <div className="flex rounded-xl border border-border bg-card p-0.5">
            <button
              onClick={() => setViewMode("grid")}
              className={`rounded-lg p-1.5 transition-colors ${
                viewMode === "grid"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Grid View"
            >
              <LayoutGrid className="size-3.5" />
            </button>
            <button
              onClick={() => setViewMode("table")}
              className={`rounded-lg p-1.5 transition-colors ${
                viewMode === "table"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Table View"
            >
              <TableIcon className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-card/60 p-10 text-center backdrop-blur-md">
          <RefreshCw className="size-7 animate-spin text-primary mb-2" />
          <p className="font-bold text-sm">Memuat data menu & outlet...</p>
          <p className="text-xs text-muted-foreground mt-0.5">Sinkronisasi data POS terpusat</p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 p-10 text-center">
          <UtensilsCrossed className="size-10 text-muted-foreground/40 mb-2" />
          <h3 className="text-base font-bold">Tidak ada menu yang ditemukan</h3>
          <p className="text-xs text-muted-foreground mt-1 max-w-sm">
            {search
              ? "Coba kata kunci pencarian lain atau ubah filter kategori."
              : "Mulai menambahkan item menu hidangan pertama Anda untuk POS."}
          </p>
          <Button
            size="sm"
            onClick={handleOpenCreateItem}
            className="mt-3 h-9 rounded-xl font-bold shadow-brand gap-1.5 text-xs"
          >
            <Plus className="size-4" />
            Tambah Menu Baru
          </Button>
        </div>
      ) : viewMode === "grid" ? (
        /* GRID VIEW */
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {filteredItems.map((item) => {
            const cost = getEffectiveMenuBomCost(item);
            const pr = item.price || 0;
            const margin = Math.max(0, pr - cost);
            const marginPct = pr > 0 ? Math.round((margin / pr) * 100) : 0;
            const assignedCount = (item.outlet_assignments || []).filter(
              (oa) => oa.available,
            ).length;
            const recipeCount = item.recipe_items?.length || item.recipe?.items?.length || 0;

            return (
              <div
                key={item.id}
                className="group relative flex flex-col justify-between rounded-2xl border border-border/80 bg-card/90 p-2.5 sm:p-3 shadow-soft transition-all hover:border-primary/40 hover:shadow-md backdrop-blur-xl"
              >
                <div>
                  {/* Photo & Status Overlay — bingkai 1:1 bersama (WYSIWYG dengan Editor) */}
                  <MenuPhotoFrame
                    src={item.image_url}
                    alt={item.name}
                    framing={resolveMenuPhotoFraming(item)}
                    className="mb-2 w-full rounded-xl border border-border/40"
                    placeholder={
                      <div className="flex flex-col items-center justify-center text-muted-foreground/40">
                        <UtensilsCrossed className="size-8 mb-1" />
                        <span className="text-xs font-semibold">Tidak ada foto</span>
                      </div>
                    }
                  >
                    {/* Status badge */}
                    <div className="absolute top-2 left-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-bold backdrop-blur-md shadow-sm ${
                          item.active
                            ? "bg-emerald-500/90 text-white"
                            : "bg-zinc-700/80 text-zinc-200"
                        }`}
                      >
                        {item.active ? "Aktif" : "Non-aktif"}
                      </span>
                    </div>

                    {/* Category badge */}
                    <div className="absolute top-2 right-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-xs font-bold text-white backdrop-blur-md">
                        <Tag className="size-2.5" />
                        {(item.category_name || "").trim() || "Tanpa Kategori"}
                      </span>
                    </div>
                  </MenuPhotoFrame>

                  {/* Title & SKU */}
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-black text-sm line-clamp-1 leading-snug">{item.name}</h3>
                  </div>
                  {item.sku && (
                    <p className="text-[0.6875rem] font-mono text-muted-foreground mt-0.5">
                      SKU: {item.sku}
                    </p>
                  )}
                  {item.description && (
                    <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                      {item.description}
                    </p>
                  )}

                  {/* Price & Margin Block */}
                  <div className="mt-2 rounded-xl bg-muted/40 p-2 border border-border/50">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs text-muted-foreground font-semibold">
                        Harga Jual
                      </span>
                      <span className="text-sm font-black text-primary">
                        {formatIDR(item.price)}
                      </span>
                    </div>
                    {cost > 0 && (
                      <div className="mt-1 flex items-center justify-between text-[0.6875rem] text-muted-foreground border-t border-border/40 pt-1">
                        <span>HPP: {formatIDR(cost)}</span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          Margin: {marginPct}%
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Outlet, Recipe BOM & Modifiers tags */}
                  <div className="mt-2 flex flex-wrap items-center gap-1 text-[0.6875rem]">
                    <button
                      onClick={() => handleOpenQuickOutlet(item)}
                      className="inline-flex items-center gap-1 rounded-lg bg-muted px-2 py-0.5 font-semibold text-foreground/80 hover:bg-secondary transition-colors"
                      title="Klik untuk ubah ketersediaan outlet"
                    >
                      <MapPin className="size-3" />
                      <span>{assignedCount > 0 ? `${assignedCount} Cabang` : "Semua Cabang"}</span>
                    </button>

                    {recipeCount > 0 && (
                      <span
                        className="inline-flex items-center gap-1 rounded-lg bg-muted px-2 py-0.5 font-semibold text-foreground/80"
                        title="Resep BOM otomatis memotong inventaris"
                      >
                        <BookOpen className="size-3" />
                        <span>{recipeCount} Bahan BOM</span>
                      </span>
                    )}

                    {(item.modifiers || []).length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-muted px-2 py-0.5 font-semibold text-foreground/80">
                        <PlusCircle className="size-3" />
                        <span>{item.modifiers?.length} Add-on</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Footer Quick Controls */}
                <div className="mt-2.5 flex items-center justify-between border-t border-border/60 pt-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleToggleStatus(item, item.active)}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                        item.active ? "bg-emerald-500" : "bg-muted"
                      }`}
                      title={item.active ? "Non-aktifkan menu" : "Aktifkan menu"}
                    >
                      <span
                        className={`pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                          item.active ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                    <span className="text-[0.6875rem] font-semibold text-muted-foreground">
                      {item.active ? "Aktif" : "Mati"}
                    </span>
                  </div>

                  <div className="flex items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleOpenQuickOutlet(item)}
                      className="h-7 w-7 p-0 rounded-lg"
                      title="Atur Ketersediaan Cabang"
                    >
                      <Store className="size-3.5 text-muted-foreground" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleOpenEditItem(item)}
                      className="h-7 w-7 p-0 rounded-lg"
                      title="Edit Menu"
                    >
                      <Edit2 className="size-3.5 text-muted-foreground hover:text-foreground" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleteTarget(item)}
                      className="h-7 w-7 p-0 rounded-lg hover:text-destructive"
                      title="Hapus Menu"
                    >
                      <Trash2 className="size-3.5 text-destructive/70" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* TABLE VIEW */
        <div className="rounded-2xl border border-border bg-card shadow-soft overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase text-muted-foreground font-bold tracking-wider">
                <tr>
                  <th className="py-2.5 pl-4 pr-3">Menu</th>
                  <th className="px-3 py-2.5">Kategori</th>
                  <th className="px-3 py-2.5">Harga Jual</th>
                  <th className="px-3 py-2.5">HPP / Margin</th>
                  <th className="px-3 py-2.5">Resep BOM</th>
                  <th className="px-3 py-2.5">Ketersediaan</th>
                  <th className="px-3 py-2.5 text-center">Status</th>
                  <th className="sticky right-0 z-10 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)] py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredItems.map((item) => {
                  const cost = getEffectiveMenuBomCost(item);
                  const pr = item.price || 0;
                  const margin = Math.max(0, pr - cost);
                  const marginPct = pr > 0 ? Math.round((margin / pr) * 100) : 0;
                  const assignedCount = (item.outlet_assignments || []).filter(
                    (oa) => oa.available,
                  ).length;
                  const recipeCount = item.recipe_items?.length || item.recipe?.items?.length || 0;

                  return (
                    <tr key={item.id} className="hover:bg-muted/30 transition-colors">
                      <td className="py-2 pl-4 pr-3">
                        <div className="flex items-center gap-2.5">
                          <MenuPhotoFrame
                            src={item.image_url}
                            alt={item.name}
                            framing={resolveMenuPhotoFraming(item)}
                            className="size-9 shrink-0 rounded-lg border border-border"
                            placeholder={
                              <UtensilsCrossed className="size-5 text-muted-foreground/40" />
                            }
                          />
                          <div>
                            <p className="font-black text-sm">{item.name}</p>
                            <p className="text-[0.6875rem] font-mono text-muted-foreground">
                              {item.sku || "Tanpa SKU"}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold">
                          <Tag className="size-3" />
                          {(item.category_name || "").trim() || "Tanpa Kategori"}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-black text-primary">{formatIDR(item.price)}</td>
                      <td className="px-3 py-3">
                        <div className="text-xs">
                          <p className="text-muted-foreground">
                            HPP: {cost > 0 ? formatIDR(cost) : "-"}
                          </p>
                          {pr > 0 && cost > 0 && (
                            <p className="font-bold text-emerald-600 dark:text-emerald-400">
                              Margin {marginPct}%
                            </p>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        {recipeCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-xl bg-muted px-2 py-1 text-xs font-semibold text-foreground/80">
                            <BookOpen className="size-3" />
                            <span>{recipeCount} Bahan</span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <button
                          onClick={() => handleOpenQuickOutlet(item)}
                          className="inline-flex items-center gap-1 rounded-xl bg-muted px-2 py-1 text-xs font-semibold text-foreground/80 hover:bg-muted"
                        >
                          <MapPin className="size-3" />
                          <span>
                            {assignedCount > 0 ? `${assignedCount} Cabang` : "Semua Cabang"}
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <button
                          onClick={() => handleToggleStatus(item, item.active)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                            item.active ? "bg-emerald-500" : "bg-muted"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                              item.active ? "translate-x-4" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </td>
                      <td className="sticky right-0 bg-card shadow-[-4px_0_8px_rgba(0,0,0,0.04)] py-3 pl-3 pr-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleOpenEditItem(item)}
                            className="h-8 w-8 p-0 rounded-xl"
                          >
                            <Edit2 className="size-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(item)}
                            className="h-8 w-8 p-0 rounded-xl text-destructive"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 1: ADD / EDIT MENU ITEM (REDESIGNED 3-TAB STRUCTURE) */}
      {itemModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-4xl h-[88vh] flex flex-col rounded-[2rem] border border-border bg-card shadow-2xl overflow-hidden">
            {/* Modal Header: Fixed top */}
            <div className="shrink-0 flex items-center justify-between border-b border-border p-5 px-6 bg-muted/20">
              <div className="flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <UtensilsCrossed className="size-5" />
                </div>
                <div>
                  <h2 className="text-xl font-black">
                    {editingItemId ? "Edit Menu Hidangan" : "Tambah Menu Hidangan Baru"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Konfigurasi menu hidangan, penetapan harga, foto, cabang outlet, dan resep BOM
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="rounded-full p-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <X className="size-5" />
              </button>
            </div>

            {/* Modal Navigation: Exactly 3 Main Tabs (Fixed below header) */}
            <div className="shrink-0 flex border-b border-border bg-muted/40 px-6 overflow-x-auto no-scrollbar gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormActiveTab("info")}
                className={`py-3 px-5 text-xs font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
                  formActiveTab === "info"
                    ? "border-primary text-primary bg-background/60 rounded-t-xl"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <Info className="size-4" />
                <span>1. INFORMASI MENU</span>
              </button>

              <button
                type="button"
                onClick={() => setFormActiveTab("pricing")}
                className={`py-3 px-5 text-xs font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
                  formActiveTab === "pricing"
                    ? "border-primary text-primary bg-background/60 rounded-t-xl"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <TrendingUp className="size-4" />
                <span>2. HARGA & PROFIT</span>
                {costPrice > effectiveSellingPrice && (
                  <span className="flex size-2 rounded-full bg-destructive animate-ping" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setFormActiveTab("variants_recipe")}
                className={`py-3 px-5 text-xs font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
                  formActiveTab === "variants_recipe"
                    ? "border-primary text-primary bg-background/60 rounded-t-xl"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <SlidersHorizontal className="size-4" />
                <span>3. VARIAN & RESEP</span>
                <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 text-xs font-black">
                  {variantGroups.length} Grup
                </span>
                {recipeItems.length > 0 && (
                  <span className="rounded-full bg-muted text-foreground/80 px-2 py-0.5 text-xs font-bold">
                    {recipeItems.length} BOM
                  </span>
                )}
              </button>
            </div>

            {/* Modal Form Wrapping Body and Fixed Footer */}
            <form
              id="menu-item-form"
              onSubmit={handleSaveMenuItem}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              {/* Scrollable Content Area: strictly fixed height across all tabs */}
              <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-6">
                {/* ================================================== */}
                {/* TAB 1: INFORMASI MENU                              */}
                {/* ================================================== */}
                {formActiveTab === "info" && (
                  <div className="space-y-6 animate-in fade-in duration-200">
                    {/* Photo Section: Compact Thumbnail + Edit Foto Button */}
                    <div className="rounded-2xl border border-border bg-muted/20 p-4">
                      <div className="flex flex-col sm:flex-row items-center gap-5">
                        {/* Photo Thumbnail — bingkai 1:1 bersama */}
                        <MenuPhotoFrame
                          src={imageUrl}
                          alt="Foto Menu"
                          framing={{
                            x: imageCropPosition?.x,
                            y: imageCropPosition?.y,
                            zoom: imageZoom,
                            rotation: imageRotation,
                          }}
                          className="size-32 shrink-0 rounded-2xl border-2 border-border shadow-sm"
                          imageClassName="transition-transform"
                          placeholder={
                            <div className="flex flex-col items-center justify-center p-2 text-center text-muted-foreground/40">
                              <ImageIcon className="size-8 mb-1" />
                              <span className="text-xs font-semibold">Belum Ada Foto</span>
                            </div>
                          }
                        >
                          {imageUrl && (
                            <span className="absolute bottom-1 right-1 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-bold text-white backdrop-blur-xs">
                              1:1 POS
                            </span>
                          )}
                        </MenuPhotoFrame>

                        {/* Photo Actions & Info */}
                        <div className="flex-1 space-y-2 text-center sm:text-left">
                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                            <Button
                              type="button"
                              onClick={handleOpenPhotoEditor}
                              className="rounded-xl font-bold text-xs gap-1.5 shadow-brand"
                            >
                              <ImageIcon className="size-3.5" />
                              Edit Foto
                            </Button>

                            {imageUrl && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setImageUrl(null);
                                  toast.info("Foto menu dihapus");
                                }}
                                className="rounded-xl text-xs gap-1 text-destructive hover:bg-destructive/10"
                              >
                                <Trash2 className="size-3.5" />
                                Hapus Foto
                              </Button>
                            )}
                          </div>

                          <p className="text-xs text-muted-foreground">
                            Klik <strong>"Edit Foto"</strong> untuk upload gambar, drag geser
                            posisi, zoom in/out (mouse wheel), dan rotasi hidangan sesuai tampilan
                            1:1 POS.
                          </p>

                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 text-[0.6875rem] text-muted-foreground">
                            <span className="rounded-md bg-muted px-2 py-0.5 font-medium">
                              Frame: 1:1 POS
                            </span>
                            <span className="rounded-md bg-muted px-2 py-0.5 font-medium">
                              Posisi: X:{imageCropPosition?.x ?? 50}% Y:{imageCropPosition?.y ?? 50}
                              %
                            </span>
                            <span className="rounded-md bg-muted px-2 py-0.5 font-medium">
                              Zoom: {Math.round(imageZoom * 100)}%
                            </span>
                            <span className="rounded-md bg-muted px-2 py-0.5 font-medium">
                              Rotasi: {imageRotation}°
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Basic Form Fields */}
                    <div className="space-y-4">
                      <div>
                        <label className="text-xs font-bold text-muted-foreground">
                          Nama Menu Hidangan <span className="text-destructive">*</span>
                        </label>
                        <Input
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Contoh: Kebab Daging Sapi Spesial"
                          className="mt-1.5 rounded-2xl font-bold text-base"
                          required
                        />
                      </div>

                      {/* Row: Kategori & Kode SKU / Barcode Satu Baris */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                        <div>
                          <div className="flex items-center justify-between h-5 mb-1.5">
                            <label className="text-xs font-bold text-muted-foreground">
                              Kategori <span className="text-destructive">*</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCatId(null);
                                setNewCatName("");
                                setNewCatDesc("");
                                setCategoryModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                            >
                              <Plus className="size-3" />
                              Tambah Kategori
                            </button>
                          </div>
                          <div className="relative">
                            <select
                              value={
                                categoryId
                                  ? categoryId
                                  : categoryName.trim() &&
                                      !categories.some(
                                        (cat) =>
                                          cat.name.trim().toLowerCase() ===
                                          categoryName.trim().toLowerCase(),
                                      )
                                    ? `__legacy__:${categoryName.trim()}`
                                    : ""
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (!val) {
                                  setCategoryId("");
                                  setCategoryName("");
                                } else if (val.startsWith("__legacy__:")) {
                                  setCategoryId("");
                                  setCategoryName(val.slice("__legacy__:".length));
                                } else {
                                  setCategoryId(val);
                                  const c = categories.find((cat) => cat.id === val);
                                  setCategoryName(c ? c.name : "");
                                }
                              }}
                              className="h-10 w-full appearance-none rounded-2xl border border-input bg-background pl-3.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-primary shadow-xs font-medium cursor-pointer"
                            >
                              {categories.length === 0 ? (
                                <option value="" disabled>
                                  -- Belum ada kategori (Klik + Tambah Kategori) --
                                </option>
                              ) : (
                                <>
                                  <option value="">Tanpa Kategori</option>
                                  {categoryName.trim() &&
                                    !categories.some(
                                      (cat) =>
                                        cat.name.trim().toLowerCase() ===
                                        categoryName.trim().toLowerCase(),
                                    ) && (
                                      <option value={`__legacy__:${categoryName.trim()}`}>
                                        {categoryName.trim()}
                                      </option>
                                    )}
                                  {categories.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </>
                              )}
                            </select>
                            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3.5 text-muted-foreground">
                              <ChevronDown className="size-4" />
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center h-5 mb-1.5">
                            <label className="text-xs font-bold text-muted-foreground">
                              Kode SKU / Barcode
                            </label>
                          </div>
                          <Input
                            value={sku}
                            onChange={(e) => setSku(e.target.value)}
                            placeholder="Contoh: KB-001"
                            className="h-10 rounded-2xl font-mono text-sm"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-bold text-muted-foreground">
                          Deskripsi Hidangan
                        </label>
                        <textarea
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          rows={2}
                          placeholder="Jelaskan komposisi rasa, porsi, atau keunikan sajian ini..."
                          className="mt-1.5 w-full rounded-2xl border border-input bg-background p-3 text-xs focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                      </div>

                      {/* Menu Active Switch */}
                      <div className="flex items-center justify-between rounded-2xl border border-border bg-muted/30 p-4">
                        <div>
                          <p className="text-sm font-bold">Status Menu Aktif</p>
                          <p className="text-xs text-muted-foreground">
                            Menu aktif dapat langsung dipilih oleh kasir di aplikasi POS
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActive(!active)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                            active ? "bg-emerald-500" : "bg-muted"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block size-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                              active ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {/* Cabang Outlet Tersedia */}
                    <div className="space-y-3 rounded-2xl border border-border bg-card/60 p-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <Store className="size-4 text-primary" />
                            <h4 className="text-xs font-bold uppercase tracking-wider text-primary">
                              Cabang Outlet Tersedia (
                              {outletAssignments.filter((o) => o.available).length}/{outlets.length}{" "}
                              Cabang)
                            </h4>
                          </div>
                          <p className="text-[0.6875rem] text-muted-foreground mt-0.5">
                            Tentukan cabang yang menjual menu ini, serta tentukan harga khusus per
                            cabang jika berbeda.
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setOutletAssignments(
                                outletAssignments.map((o) => ({ ...o, available: true })),
                              );
                              toast.success("Semua cabang diaktifkan");
                            }}
                            className="h-7 rounded-xl text-xs"
                          >
                            Pilih Semua
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setOutletAssignments(
                                outletAssignments.map((o) => ({ ...o, available: false })),
                              );
                              toast.info("Semua cabang dinonaktifkan");
                            }}
                            className="h-7 rounded-xl text-xs"
                          >
                            Batal Semua
                          </Button>
                        </div>
                      </div>

                      {outlets.length === 0 ? (
                        <div className="p-4 text-center text-xs text-muted-foreground">
                          Belum ada outlet terdaftar. Menu hidangan akan berlaku global di POS.
                        </div>
                      ) : (
                        <div className="divide-y divide-border/60 rounded-xl border border-border/60 bg-background overflow-hidden">
                          {outletAssignments.map((oa, idx) => (
                            <div
                              key={oa.outlet_id}
                              className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-muted/10 transition-colors"
                            >
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const updated = [...outletAssignments];
                                    const target = updated[idx];
                                    if (target) {
                                      target.available = !target.available;
                                      setOutletAssignments(updated);
                                    }
                                  }}
                                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                                    oa.available ? "bg-emerald-500" : "bg-muted"
                                  }`}
                                >
                                  <span
                                    className={`pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                                      oa.available ? "translate-x-4" : "translate-x-0"
                                    }`}
                                  />
                                </button>
                                <div>
                                  <p className="font-bold text-xs">{oa.outlet_name}</p>
                                  <span
                                    className={`text-xs font-semibold ${
                                      oa.available
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-muted-foreground"
                                    }`}
                                  >
                                    {oa.available
                                      ? "Tersedia di cabang ini"
                                      : "Kosong / Tidak dijual"}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                <span className="text-[0.6875rem] text-muted-foreground whitespace-nowrap">
                                  Harga Khusus:
                                </span>
                                <IndonesianPriceInput
                                  placeholder={`Standar (${formatIDR(price)})`}
                                  value={oa.selling_price}
                                  onChange={(val) => {
                                    const updated = [...outletAssignments];
                                    const target = updated[idx];
                                    if (target) {
                                      target.selling_price = val;
                                      setOutletAssignments(updated);
                                    }
                                  }}
                                  allowNull
                                  className="w-36 rounded-xl text-xs h-8"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ================================================== */}
                {/* TAB 2: HARGA & PROFIT                              */}
                {/* ================================================== */}
                {formActiveTab === "pricing" && (
                  <div className="space-y-6 animate-in fade-in duration-200">
                    {/* Pricing Inputs Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* Harga Jual Standar */}
                      <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
                        <label className="text-xs font-bold text-muted-foreground flex items-center justify-between">
                          <span>
                            Harga Jual Standar (Rp) <span className="text-destructive">*</span>
                          </span>
                          <span className="text-primary font-black">{formatIDR(price)}</span>
                        </label>
                        <IndonesianPriceInput
                          value={price}
                          onChange={(val) => setPrice(val || 0)}
                          placeholder="Contoh: 35.000"
                          className="rounded-xl text-lg font-black"
                          required
                        />
                        <p className="text-[0.6875rem] text-muted-foreground">
                          Harga standar menu di POS kasir sebelum varian dan diskon.
                        </p>
                      </div>

                      {/* HPP (Harga Pokok Penjualan) */}
                      <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold text-muted-foreground">
                            HPP / Biaya Bahan Baku (Rp)
                          </label>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={calculateBOMCost}
                            className="h-6 rounded-lg text-xs font-bold text-foreground/75 gap-1 hover:bg-muted"
                            title="Hitung otomatis dari resep bahan baku Tab 3"
                          >
                            <Sparkles className="size-3" />
                            Hitung dari BOM Resep
                          </Button>
                        </div>
                        <IndonesianPriceInput
                          value={costPrice}
                          onChange={(val) => {
                            if (userRole === "manager" && managerPermissions?.can_edit_menu_recipes === false) {
                              toast.error("Akses ubah HPP menu dinonaktifkan untuk Manager oleh Owner");
                              return;
                            }
                            setCostPrice(val || 0);
                          }}
                          disabled={userRole === "manager" && managerPermissions?.can_edit_menu_recipes === false}
                          placeholder="Contoh: 18.000"
                          className="rounded-xl text-lg font-bold"
                        />
                        <p className="text-[0.6875rem] text-muted-foreground flex items-center justify-between">
                          <span>
                            Format: {formatIDR(costPrice)}
                            {userRole === "manager" && managerPermissions?.can_edit_menu_recipes === false && (
                              <span className="ml-1 text-foreground/75 font-bold">(Terkunci oleh Owner)</span>
                            )}
                          </span>
                          {recipeItems.length > 0 && (
                            <span className="text-foreground/75 font-semibold">
                              {recipeItems.length} bahan baku terhubung
                            </span>
                          )}
                        </p>
                      </div>

                      {/* Harga Promo (Opsional) */}
                      <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                            <BadgePercent className="size-3.5 text-rose-500" />
                            <span>Harga Promo (Rp) - Opsional</span>
                          </label>
                          {promoPrice !== null && (
                            <button
                              type="button"
                              onClick={() => setPromoPrice(null)}
                              className="text-xs font-bold text-destructive hover:underline"
                            >
                              Hapus Promo
                            </button>
                          )}
                        </div>
                        <IndonesianPriceInput
                          value={promoPrice}
                          onChange={(val) => setPromoPrice(val)}
                          allowNull
                          placeholder="Contoh: 29.000 (Kosongkan jika harga normal)"
                          className="rounded-xl text-base font-bold text-rose-600 dark:text-rose-400"
                        />
                        <p className="text-[0.6875rem] text-muted-foreground">
                          {promoPrice && promoPrice < price
                            ? `Diskon Rp ${(price - promoPrice).toLocaleString("id-ID")} (${Math.round(((price - promoPrice) / price) * 100)}%) aktif di POS!`
                            : "Jika diisi, kasir POS akan menampilkan harga coret dan badge PROMO."}
                        </p>
                      </div>

                      <div className="rounded-2xl border border-border bg-card overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setOjolPriceOpen((v) => !v)}
                          className="w-full flex items-center justify-between px-4 py-3 text-left text-xs font-bold text-foreground"
                        >
                          <span>Harga Khusus Ojol (Opsional)</span>
                          <ChevronRight
                            className={cn(
                              "size-4 transition-transform",
                              ojolPriceOpen ? "rotate-90" : "",
                            )}
                          />
                        </button>
                        {ojolPriceOpen && (
                          <div className="px-4 pb-4 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-border">
                            {(
                              [
                                ["GoFood", channelGofood, setChannelGofood],
                                ["GrabFood", channelGrabfood, setChannelGrabfood],
                                ["ShopeeFood", channelShopeefood, setChannelShopeefood],
                              ] as const
                            ).map(([label, val, setter]) => (
                              <div key={label}>
                                <label className="text-[0.65rem] font-bold text-muted-foreground">
                                  {label}
                                </label>
                                <IndonesianPriceInput
                                  value={val}
                                  onChange={(n) => setter(n)}
                                  allowNull
                                  placeholder="Pakai harga normal"
                                  className="mt-1 rounded-xl text-sm font-bold"
                                />
                              </div>
                            ))}
                            <p className="sm:col-span-3 text-[0.65rem] text-muted-foreground">
                              Kosongkan untuk memakai harga normal/promo di POS channel ojol.
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Pajak / Tax Rate (%) */}
                      <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold text-muted-foreground flex items-center gap-1">
                            <Percent className="size-3.5 text-foreground/75" />
                            <span>Tarif Pajak Konsumen (%)</span>
                          </label>
                          <div className="flex items-center gap-1">
                            {[0, 10, 11].map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                onClick={() => setTaxRate(pct)}
                                className={`rounded-md px-1.5 py-0.5 text-xs font-bold transition-colors ${
                                  taxRate === pct
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-muted text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {pct}%
                              </button>
                            ))}
                          </div>
                        </div>
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          value={taxRate}
                          onChange={(e) => setTaxRate(Number(e.target.value) || 0)}
                          placeholder="0"
                          className="rounded-xl text-base font-bold"
                        />
                        <p className="text-[0.6875rem] text-muted-foreground">
                          Estimasi Pajak: {formatIDR(estimatedTaxAmount)} per porsi
                        </p>
                      </div>
                    </div>

                    {/* PROFIT & MARGIN ANALYSIS KPI CARD */}
                    <div className="rounded-3xl border border-border bg-card p-5 space-y-4 shadow-sm">
                      <div className="flex items-center justify-between border-b border-border/60 pb-3">
                        <div className="flex items-center gap-2">
                          <div className="flex size-7 items-center justify-center rounded-xl bg-primary/10 text-primary">
                            <TrendingUp className="size-4" />
                          </div>
                          <span className="text-xs font-black uppercase tracking-wider text-foreground">
                            Kalkulasi Profit Margin Otomatis
                          </span>
                        </div>
                        <span className="text-[0.6875rem] text-muted-foreground">
                          Basis Harga Jual: <strong>{formatIDR(effectiveSellingPrice)}</strong>
                        </span>
                      </div>

                      {/* KPI Metrics */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div>
                          <span className="text-[0.6875rem] text-muted-foreground font-semibold">
                            Keuntungan Kotor
                          </span>
                          <p
                            className={`text-xl font-black mt-0.5 ${marginNominal < 0 ? "text-destructive" : "text-foreground"}`}
                          >
                            {formatIDR(marginNominal)}
                          </p>
                        </div>

                        <div>
                          <span className="text-[0.6875rem] text-muted-foreground font-semibold">
                            Gross Margin (%)
                          </span>
                          <p
                            className={`text-xl font-black mt-0.5 ${
                              marginPercentage >= 40
                                ? "text-emerald-600 dark:text-emerald-400"
                                : marginPercentage >= 20
                                  ? "text-foreground/75"
                                  : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {marginPercentage}%
                          </p>
                        </div>

                        <div>
                          <span className="text-[0.6875rem] text-muted-foreground font-semibold">
                            Pajak ({taxRate}%)
                          </span>
                          <p className="text-xl font-black mt-0.5 text-foreground">
                            {formatIDR(estimatedTaxAmount)}
                          </p>
                        </div>

                        <div>
                          <span className="text-[0.6875rem] text-muted-foreground font-semibold">
                            Total Konsumen
                          </span>
                          <p className="text-xl font-black mt-0.5 text-primary">
                            {formatIDR(finalConsumerPrice)}
                          </p>
                        </div>
                      </div>

                      {/* MARGIN INDICATOR BADGES & ALERTS */}
                      <div className="pt-1">
                        {costPrice > effectiveSellingPrice ? (
                          <div className="flex items-center gap-2.5 rounded-2xl border-2 border-destructive/40 bg-destructive/10 p-3 text-destructive animate-pulse">
                            <ShieldAlert className="size-5 shrink-0" />
                            <div className="text-xs">
                              <p className="font-black">
                                PERINGATAN: HPP LEBIH BESAR DARI HARGA JUAL!
                              </p>
                              <p className="text-[0.6875rem] opacity-90">
                                HPP ({formatIDR(costPrice)}) melebihi harga jual (
                                {formatIDR(effectiveSellingPrice)}). Menu ini akan mengalami
                                kerugian sebesar{" "}
                                <strong>{formatIDR(Math.abs(marginNominal))}</strong> per porsi.
                              </p>
                            </div>
                          </div>
                        ) : marginPercentage >= 40 ? (
                          <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            <div className="text-xs">
                              <p className="font-black">Margin Sehat & Aman (≥ 40%)</p>
                              <p className="text-[0.6875rem] opacity-90">
                                Margin keuntungan sebesar {marginPercentage}% sangat baik untuk
                                menjaga kelangsungan operasional dan profit restoran.
                              </p>
                            </div>
                          </div>
                        ) : marginPercentage >= 20 ? (
                          <div className="flex items-center gap-2.5 rounded-2xl border border-border bg-muted p-3 text-foreground/75">
                            <AlertTriangle className="size-5 shrink-0 text-foreground/75" />
                            <div className="text-xs">
                              <p className="font-black">Margin Rendah / Waspada (20% - 39%)</p>
                              <p className="text-[0.6875rem] opacity-90">
                                Margin keuntungan sebesar {marginPercentage}% masih aman namun
                                berisiko jika harga bahan baku di inventaris mengalami lonjakan.
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-700 dark:text-rose-300">
                            <AlertTriangle className="size-5 shrink-0 text-rose-600 dark:text-rose-400" />
                            <div className="text-xs">
                              <p className="font-black">Margin Tipis / Berisiko (&lt; 20%)</p>
                              <p className="text-[0.6875rem] opacity-90">
                                Margin keuntungan sebesar {marginPercentage}% berada di bawah batas
                                aman. Disarankan melakukan penyesuaian harga jual atau efisiensi
                                porsi resep.
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* ================================================== */}
                {/* TAB 3: VARIAN & RESEP                              */}
                {/* ================================================== */}
                {formActiveTab === "variants_recipe" && (
                  <div className="space-y-8 animate-in fade-in duration-200">
                    {/* BAGIAN 1: KELOMPOK VARIAN (VARIANT GROUPS) */}
                    <div className="space-y-4 rounded-3xl border border-border bg-card/60 p-5 shadow-sm">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border pb-4">
                        <div>
                          <div className="flex items-center gap-2 text-sm font-black text-primary">
                            <SlidersHorizontal className="size-4" />
                            <span>
                              1. Kelompok Varian Hidangan ({variantGroups.length} Grup Varian &
                              Add-on)
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Pilihan ukuran, level pedas, kemasan, atau topping untuk kasir POS.
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {/* Preset Templates Dropdown */}
                          <div className="flex items-center gap-1 bg-muted/60 rounded-xl p-1 border border-border/60">
                            <Sparkles className="size-3.5 text-primary ml-1.5" />
                            <span className="text-xs font-bold text-muted-foreground mr-1">
                              Preset:
                            </span>
                            {VARIANT_TEMPLATES.map((tpl) => (
                              <button
                                key={tpl.id}
                                type="button"
                                onClick={() => applyVariantTemplate(tpl.id)}
                                className="rounded-lg bg-background px-2 py-1 text-xs font-bold hover:bg-primary hover:text-primary-foreground transition-all shadow-xs"
                                title={`Tambahkan preset grup ${tpl.name}`}
                              >
                                + {tpl.badge}
                              </button>
                            ))}
                          </div>

                          {/* Single + Tambah Group Button */}
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            onClick={() =>
                              setVariantGroups([
                                ...variantGroups,
                                {
                                  id: crypto.randomUUID(),
                                  name: "",
                                  selection_type: "single",
                                  is_required: true,
                                  sort_order: variantGroups.length,
                                  options: [
                                    {
                                      id: crypto.randomUUID(),
                                      name: "",
                                      additional_price: 0,
                                      price_adjustment: 0,
                                      is_default: true,
                                      sort_order: 0,
                                    },
                                  ],
                                },
                              ])
                            }
                            className="rounded-xl text-xs gap-1.5 shadow-brand font-bold"
                          >
                            <Plus className="size-3.5" />
                            Tambah Grup Variant
                          </Button>
                        </div>
                      </div>

                      {variantGroups.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                          <SlidersHorizontal className="size-8 text-muted-foreground/40 mx-auto mb-2" />
                          <p className="font-bold">Belum ada grup varian.</p>
                          <p className="mt-1">
                            Klik <strong>"Tambah Grup Variant"</strong> untuk membuat grup baru,
                            atau gunakan salah satu <strong>Preset</strong> cepat di atas.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {variantGroups.map((group, gIdx) => (
                            <div
                              key={group.id || `group-${gIdx}`}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData("text/plain", `${gIdx}`);
                                setDraggedGroupIndex(gIdx);
                              }}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "move";
                                setDragOverGroupIndex(gIdx);
                              }}
                              onDragLeave={() => {
                                if (dragOverGroupIndex === gIdx) setDragOverGroupIndex(null);
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                handleDropGroup(gIdx);
                              }}
                              onDragEnd={() => {
                                setDraggedGroupIndex(null);
                                setDragOverGroupIndex(null);
                              }}
                              className={`rounded-2xl border transition-all p-4 space-y-3 ${
                                dragOverGroupIndex === gIdx
                                  ? "border-primary ring-2 ring-primary/40 bg-primary/5 shadow-md"
                                  : "border-border/80 bg-background/95 shadow-sm"
                              } ${draggedGroupIndex === gIdx ? "opacity-40" : "opacity-100"}`}
                            >
                              {/* Group Header: Drag Handle, Name, Cara Pilih, Pilihan Wajib Dipilih, Delete */}
                              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border/60 pb-3">
                                <div className="flex items-center gap-2 flex-1">
                                  {/* Drag handle icon for Group */}
                                  <div
                                    className="flex items-center justify-center p-1.5 rounded-lg text-muted-foreground/60 hover:text-foreground cursor-grab active:cursor-grabbing hover:bg-muted/60 transition-colors shrink-0"
                                    title="Klik & tahan untuk memindahkan urutan grup varian"
                                  >
                                    <GripVertical className="size-4" />
                                  </div>

                                  <span className="inline-flex items-center justify-center rounded-lg bg-primary/10 text-primary px-2 py-1 text-xs font-black shrink-0">
                                    #{gIdx + 1}
                                  </span>

                                  <Input
                                    placeholder="Nama Grup (cth: Ukuran, Level Pedas, Packaging, Topping)"
                                    value={group.name}
                                    onChange={(e) => {
                                      const updated = [...variantGroups];
                                      const cur = updated[gIdx];
                                      if (cur) {
                                        updated[gIdx] = { ...cur, name: e.target.value };
                                        setVariantGroups(updated);
                                      }
                                    }}
                                    className="h-9 rounded-xl text-xs font-bold flex-1"
                                  />
                                </div>

                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  {/* Cara Pilih Dropdown (Clean, user-friendly labels) */}
                                  <div className="flex items-center gap-1.5 bg-muted/60 rounded-xl px-2.5 py-1 border border-border/60">
                                    <span className="text-[0.6875rem] font-semibold text-muted-foreground whitespace-nowrap">
                                      Cara Pilih:
                                    </span>
                                    <select
                                      value={group.selection_type || "single"}
                                      onChange={(e) => {
                                        const updated = [...variantGroups];
                                        const cur = updated[gIdx];
                                        if (cur) {
                                          updated[gIdx] = {
                                            ...cur,
                                            selection_type: e.target.value as "single" | "multiple",
                                          };
                                          setVariantGroups(updated);
                                        }
                                      }}
                                      className="h-7 rounded-lg border-0 bg-transparent text-xs font-bold text-foreground focus:outline-none cursor-pointer"
                                    >
                                      <option value="single">Pilih satu</option>
                                      <option value="multiple">Bisa pilih lebih dari satu</option>
                                    </select>
                                  </div>

                                  {/* Required Checkbox: Pilihan wajib dipilih */}
                                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground font-semibold cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={group.is_required !== false}
                                      onChange={(e) => {
                                        const updated = [...variantGroups];
                                        const cur = updated[gIdx];
                                        if (cur) {
                                          updated[gIdx] = { ...cur, is_required: e.target.checked };
                                          setVariantGroups(updated);
                                        }
                                      }}
                                      className="rounded border-border text-primary focus:ring-primary size-3.5"
                                    />
                                    <span className="whitespace-nowrap">Pilihan wajib dipilih</span>
                                  </label>

                                  {/* Delete Group Button */}
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      setVariantGroups(variantGroups.filter((_, i) => i !== gIdx))
                                    }
                                    className="h-8 w-8 p-0 text-destructive rounded-xl hover:bg-destructive/10 shrink-0"
                                    title="Hapus grup varian ini"
                                  >
                                    <Trash2 className="size-4" />
                                  </Button>
                                </div>
                              </div>

                              {/* Group Options List with Drag & Drop Reorder */}
                              <div className="space-y-2 pt-1">
                                <div className="flex items-center justify-between text-[0.6875rem] font-bold text-muted-foreground px-1">
                                  <span>
                                    Pilihan / Opsi dalam grup (Tarik ikon untuk atur posisi):
                                  </span>
                                  <span>Harga Tambahan (+Rp)</span>
                                </div>

                                {!group.options || group.options.length === 0 ? (
                                  <p className="text-xs text-muted-foreground italic px-1 py-1">
                                    Belum ada pilihan. Klik "Tambah Pilihan" di bawah.
                                  </p>
                                ) : (
                                  group.options.map((opt, oIdx) => (
                                    <div
                                      key={opt.id || `opt-${oIdx}`}
                                      draggable
                                      onDragStart={(e) => {
                                        e.stopPropagation();
                                        e.dataTransfer.setData("text/plain", `${gIdx}-${oIdx}`);
                                        setDraggedOption({ groupIndex: gIdx, optionIndex: oIdx });
                                      }}
                                      onDragOver={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        e.dataTransfer.dropEffect = "move";
                                        setDragOverOption({ groupIndex: gIdx, optionIndex: oIdx });
                                      }}
                                      onDragLeave={(e) => {
                                        e.stopPropagation();
                                        if (
                                          dragOverOption?.groupIndex === gIdx &&
                                          dragOverOption?.optionIndex === oIdx
                                        ) {
                                          setDragOverOption(null);
                                        }
                                      }}
                                      onDrop={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        handleDropOption(gIdx, oIdx);
                                      }}
                                      onDragEnd={(e) => {
                                        e.stopPropagation();
                                        setDraggedOption(null);
                                        setDragOverOption(null);
                                      }}
                                      className={`flex items-center gap-2 rounded-xl border p-2 transition-all shadow-xs ${
                                        dragOverOption?.groupIndex === gIdx &&
                                        dragOverOption?.optionIndex === oIdx
                                          ? "border-primary ring-2 ring-primary/40 bg-primary/5"
                                          : "border-border/70 bg-card"
                                      } ${
                                        draggedOption?.groupIndex === gIdx &&
                                        draggedOption?.optionIndex === oIdx
                                          ? "opacity-40"
                                          : "opacity-100"
                                      }`}
                                    >
                                      {/* Drag Handle Icon for Option */}
                                      <div
                                        className="p-1 rounded text-muted-foreground/50 hover:text-foreground cursor-grab active:cursor-grabbing hover:bg-muted/60 shrink-0"
                                        title="Klik & tahan untuk memindahkan urutan pilihan"
                                      >
                                        <GripVertical className="size-3.5" />
                                      </div>

                                      {/* Option Name */}
                                      <Input
                                        placeholder="Nama Pilihan (cth: Small, Sedang, Take Away, Extra Keju)"
                                        value={opt.name}
                                        onChange={(e) => {
                                          const updated = [...variantGroups];
                                          const curG = updated[gIdx];
                                          if (!curG) return;
                                          const updatedOpts = [...(curG.options || [])];
                                          const curO = updatedOpts[oIdx];
                                          if (!curO) return;
                                          updatedOpts[oIdx] = { ...curO, name: e.target.value };
                                          updated[gIdx] = { ...curG, options: updatedOpts };
                                          setVariantGroups(updated);
                                        }}
                                        className="h-8 rounded-lg text-xs flex-1 font-medium"
                                      />

                                      {/* Option Price Adjustment */}
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className="text-[0.6875rem] text-muted-foreground font-bold">
                                          +Rp
                                        </span>
                                        <IndonesianPriceInput
                                          placeholder="0"
                                          prefix=""
                                          value={
                                            Number(opt.additional_price ?? opt.price_adjustment) ||
                                            0
                                          }
                                          onChange={(val) => {
                                            const numVal = val || 0;
                                            const updated = [...variantGroups];
                                            const curG = updated[gIdx];
                                            if (!curG) return;
                                            const updatedOpts = [...(curG.options || [])];
                                            const curO = updatedOpts[oIdx];
                                            if (!curO) return;
                                            updatedOpts[oIdx] = {
                                              ...curO,
                                              additional_price: numVal,
                                              price_adjustment: numVal,
                                            };
                                            updated[gIdx] = { ...curG, options: updatedOpts };
                                            setVariantGroups(updated);
                                          }}
                                          className="h-8 w-24 rounded-lg text-xs font-bold"
                                        />
                                      </div>

                                      {/* Default radio/checkbox toggle */}
                                      <label className="flex items-center gap-1 px-1 text-xs text-muted-foreground cursor-pointer shrink-0 select-none">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(opt.is_default)}
                                          onChange={(e) => {
                                            const updated = [...variantGroups];
                                            const curG = updated[gIdx];
                                            if (!curG) return;
                                            const updatedOpts = [...(curG.options || [])];
                                            if (
                                              group.selection_type === "single" &&
                                              e.target.checked
                                            ) {
                                              for (let i = 0; i < updatedOpts.length; i++) {
                                                const optItem = updatedOpts[i];
                                                if (optItem) {
                                                  updatedOpts[i] = {
                                                    ...optItem,
                                                    is_default: i === oIdx,
                                                  };
                                                }
                                              }
                                            } else {
                                              const curO = updatedOpts[oIdx];
                                              if (curO) {
                                                updatedOpts[oIdx] = {
                                                  ...curO,
                                                  is_default: e.target.checked,
                                                };
                                              }
                                            }
                                            updated[gIdx] = { ...curG, options: updatedOpts };
                                            setVariantGroups(updated);
                                          }}
                                          className="rounded border-border text-primary focus:ring-primary size-3"
                                        />
                                        <span>Bawaan</span>
                                      </label>

                                      {/* Delete Option */}
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => {
                                          const updated = [...variantGroups];
                                          const curG = updated[gIdx];
                                          if (!curG) return;
                                          updated[gIdx] = {
                                            ...curG,
                                            options: (curG.options || []).filter(
                                              (_, i) => i !== oIdx,
                                            ),
                                          };
                                          setVariantGroups(updated);
                                        }}
                                        className="h-7 w-7 p-0 text-destructive/80 hover:text-destructive rounded-lg shrink-0"
                                        title="Hapus opsi"
                                      >
                                        <Trash2 className="size-3.5" />
                                      </Button>
                                    </div>
                                  ))
                                )}

                                {/* Button: Tambah Pilihan */}
                                <div className="pt-1">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      const updated = [...variantGroups];
                                      const curG = updated[gIdx];
                                      if (!curG) return;
                                      const nextOpts = [...(curG.options || [])];
                                      nextOpts.push({
                                        id: crypto.randomUUID(),
                                        name: "",
                                        additional_price: 0,
                                        price_adjustment: 0,
                                        sort_order: nextOpts.length,
                                      });
                                      updated[gIdx] = { ...curG, options: nextOpts };
                                      setVariantGroups(updated);
                                    }}
                                    className="rounded-xl text-xs gap-1 border-dashed hover:border-primary text-primary"
                                  >
                                    <Plus className="size-3.5" />
                                    Tambah Pilihan
                                  </Button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* BAGIAN 2: INTERACTIVE LIVE POS PREVIEW */}
                    <div className="rounded-3xl border-2 border-primary/30 bg-card p-5 shadow-sm space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3">
                        <div className="flex items-center gap-2">
                          <div className="flex size-7 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                            <Eye className="size-4" />
                          </div>
                          <div>
                            <h4 className="text-xs font-black uppercase tracking-wider text-foreground">
                              Preview Tampilan POS (Live Interactive Simulator)
                            </h4>
                            <p className="text-[0.6875rem] text-muted-foreground">
                              Simulasi interaksi kasir dan perhitungan harga di POS.
                            </p>
                          </div>
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setPreviewSelectedOptions({});
                            toast.info("Pilihan simulasi preview direset");
                          }}
                          className="h-7 rounded-xl text-xs text-muted-foreground hover:text-foreground"
                        >
                          Reset Pilihan
                        </Button>
                      </div>

                      {/* Simulator Layout */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                        {/* Product Preview Card */}
                        <div className="rounded-2xl border border-border bg-card p-3 space-y-2.5 shadow-sm">
                          <MenuPhotoFrame
                            src={imageUrl}
                            alt="POS Preview"
                            framing={{
                              x: imageCropPosition?.x,
                              y: imageCropPosition?.y,
                              zoom: imageZoom,
                              rotation: imageRotation,
                            }}
                            className="w-full rounded-xl border border-border/60"
                            placeholder={
                              <UtensilsCrossed className="size-8 text-muted-foreground/40" />
                            }
                          >
                            {promoPrice && promoPrice < price && (
                              <div className="absolute top-2 right-2">
                                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-black uppercase tracking-wider text-white shadow-md">
                                  PROMO
                                </span>
                              </div>
                            )}
                          </MenuPhotoFrame>

                          <div>
                            <p className="text-xs font-bold text-primary uppercase tracking-wider">
                              {categoryName || "Tanpa Kategori"}
                            </p>
                            <h5 className="font-black text-sm text-foreground line-clamp-1">
                              {name || "Nama Menu Hidangan"}
                            </h5>
                            {promoPrice && promoPrice < price ? (
                              <div className="flex items-baseline gap-1.5 mt-0.5">
                                <p className="font-black text-sm text-rose-600 dark:text-rose-400">
                                  {formatIDR(promoPrice)}
                                </p>
                                <p className="text-xs text-muted-foreground line-through">
                                  {formatIDR(price)}
                                </p>
                              </div>
                            ) : (
                              <p className="font-black text-sm text-primary mt-0.5">
                                {formatIDR(price)}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Interactive Customization Selector (2 Columns) */}
                        <div className="md:col-span-2 space-y-3">
                          {variantGroups.length === 0 ? (
                            <div className="rounded-2xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                              Tambahkan grup varian di atas untuk melihat pilihan simulasi kasir.
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {variantGroups.map((group, gIdx) => {
                                const gKey = group.id || group.name || `group-${gIdx}`;
                                const selected = previewSelectedOptions[gKey] || [];
                                const isSingle = group.selection_type === "single";

                                return (
                                  <div
                                    key={gKey}
                                    className="rounded-xl border border-border/80 bg-background/80 p-3 space-y-2"
                                  >
                                    <div className="flex items-center justify-between">
                                      <div className="flex items-center gap-1.5">
                                        <span className="flex size-5 items-center justify-center rounded-md bg-primary/10 text-xs font-black text-primary">
                                          {gIdx + 1}
                                        </span>
                                        <span className="text-xs font-black text-foreground">
                                          {group.name || `Grup #${gIdx + 1}`}
                                        </span>
                                      </div>
                                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold text-muted-foreground">
                                        {isSingle ? "Pilih satu" : "Bisa pilih lebih dari satu"}
                                      </span>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                      {(group.options || []).map((opt, oIdx) => {
                                        const optKey = opt.id || opt.name || `opt-${oIdx}`;
                                        const isOptSelected = selected.includes(optKey);
                                        const optPrice =
                                          Number(opt.additional_price ?? opt.price_adjustment) || 0;

                                        return (
                                          <button
                                            key={optKey}
                                            type="button"
                                            onClick={() => {
                                              setPreviewSelectedOptions((prev) => {
                                                const cur = prev[gKey] || [];
                                                if (isSingle) {
                                                  return { ...prev, [gKey]: [optKey] };
                                                } else {
                                                  const exists = cur.includes(optKey);
                                                  return {
                                                    ...prev,
                                                    [gKey]: exists
                                                      ? cur.filter((k) => k !== optKey)
                                                      : [...cur, optKey],
                                                  };
                                                }
                                              });
                                            }}
                                            className={`flex items-center justify-between rounded-xl border p-2 text-left transition-all ${
                                              isOptSelected
                                                ? "border-primary bg-primary/10 text-primary shadow-xs font-bold ring-1 ring-primary"
                                                : "border-border bg-card hover:bg-muted/50 text-foreground"
                                            }`}
                                          >
                                            <div className="min-w-0 flex-1 pr-1">
                                              <p className="text-[0.6875rem] font-bold truncate">
                                                {opt.name || `Pilihan #${oIdx + 1}`}
                                              </p>
                                              <p className="text-xs opacity-80">
                                                {optPrice > 0 ? `+${formatIDR(optPrice)}` : "+Rp 0"}
                                              </p>
                                            </div>
                                            <div
                                              className={`size-3.5 shrink-0 border transition-colors flex items-center justify-center ${
                                                isSingle ? "rounded-full" : "rounded"
                                              } ${
                                                isOptSelected
                                                  ? "border-primary bg-primary text-primary-foreground"
                                                  : "border-muted-foreground/40 bg-background"
                                              }`}
                                            >
                                              {isOptSelected && <Check className="size-2.5" />}
                                            </div>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Live Total POS Price Display */}
                          {(() => {
                            let additions = 0;
                            for (const g of variantGroups) {
                              const gKey = g.id || g.name;
                              const sel = previewSelectedOptions[gKey] || [];
                              for (const o of g.options || []) {
                                const oKey = o.id || o.name;
                                if (sel.includes(oKey)) {
                                  additions +=
                                    Number(o.additional_price ?? o.price_adjustment) || 0;
                                }
                              }
                            }
                            const simulatedTotal = effectiveSellingPrice + additions;

                            return (
                              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="text-xs">
                                  <span className="text-muted-foreground font-semibold">
                                    Total di Layar POS:
                                  </span>
                                  <p className="text-xs text-muted-foreground">
                                    Harga Dasar ({formatIDR(effectiveSellingPrice)}) + Tambahan
                                    Varian ({formatIDR(additions)})
                                  </p>
                                </div>
                                <div className="text-right">
                                  <p className="text-lg font-black text-primary">
                                    {formatIDR(simulatedTotal)}
                                  </p>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    </div>

                    {/* BAGIAN 3: RESEP BAHAN BAKU (BOM - BILL OF MATERIALS) */}
                    <div className="space-y-4 rounded-3xl border border-border bg-card/60 p-5 shadow-sm">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
                        <div>
                          <div className="flex items-center gap-2 text-sm font-black text-foreground/75">
                            <BookOpen className="size-4" />
                            <span>2. Resep Bahan Baku (BOM)</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={calculateBOMCost}
                            className="rounded-xl text-xs gap-1 font-bold text-foreground/75 hover:bg-muted"
                          >
                            <Sparkles className="size-3.5" />
                            Kalkulasi & Terapkan ke HPP
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setRecipeItems([
                                ...recipeItems,
                                { ingredient_name: "", quantity: 1, unit: "gram" },
                              ])
                            }
                            className="rounded-xl text-xs gap-1"
                          >
                            <Plus className="size-3.5" />
                            Tambah Bahan
                          </Button>
                        </div>
                      </div>

                      {recipeItems.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                          Belum ada bahan baku terhubung ke menu ini. Klik "+ Tambah Bahan" untuk
                          menghubungkan resep ke stok inventaris.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {recipeItems.map((r, idx) => {
                            const matchedDeduped =
                              deduplicatedIngredients.find(
                                (inv) =>
                                  (r.inventory_item_id &&
                                    (inv.id === r.inventory_item_id ||
                                      inv.allIds.includes(r.inventory_item_id))) ||
                                  (inv.name &&
                                    r.ingredient_name &&
                                    inv.name.toLowerCase().trim() ===
                                      r.ingredient_name.toLowerCase().trim()),
                              );
                            const matchedInv =
                              matchedDeduped ||
                              inventoryIngredients.find((inv) => inv.id === r.inventory_item_id) ||
                              inventoryIngredients.find(
                                (inv) =>
                                  inv.name &&
                                  r.ingredient_name &&
                                  inv.name.toLowerCase().trim() === r.ingredient_name.toLowerCase().trim(),
                              );

                            return (
                              <div
                                key={idx}
                                className="rounded-2xl border border-border bg-background p-3 space-y-2 shadow-xs"
                              >
                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                  {/* Inventory Selector Dropdown (Deduplicated across active branches) */}
                                  <div className="flex-1">
                                    <select
                                      value={
                                        matchedDeduped?.id ||
                                        r.inventory_item_id ||
                                        (r.ingredient_name ? "__custom__" : "")
                                      }
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        const updated = [...recipeItems];
                                        const cur = updated[idx];
                                        if (!cur) return;
                                        if (val === "__custom__") {
                                          cur.inventory_item_id = null;
                                        } else {
                                          const matched =
                                            deduplicatedIngredients.find((inv) => inv.id === val) ||
                                            inventoryIngredients.find((inv) => inv.id === val);
                                          if (matched) {
                                            cur.inventory_item_id = matched.id;
                                            cur.ingredient_name = matched.name;
                                            // Auto-set recipe unit to matched.yield_unit (e.g. "pcs" for Tortilla, "gram" for Daging)
                                            const targetUnit = matched.yield_unit || matched.unit || "gram";
                                            cur.unit = targetUnit;
                                            cur.quantity = cur.quantity || 1;
                                            if (matched.cost_price && matched.cost_price > 0) {
                                              const invQty = convertRecipeToInventoryQuantity(
                                                cur.quantity,
                                                cur.unit,
                                                matched.unit,
                                                matched.yield_per_unit,
                                                matched.yield_unit,
                                              );
                                              cur.cost_estimate = Math.round(
                                                invQty * matched.cost_price,
                                              );
                                            } else {
                                              cur.cost_estimate = 0;
                                            }
                                          }
                                        }
                                        setRecipeItems(updated);
                                        const autoHpp = recalcRecipeHPP(updated, inventoryIngredients);
                                        if (autoHpp > 0) setCostPrice(autoHpp);
                                      }}
                                      className="h-9 w-full rounded-xl border border-input bg-background px-3 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                    >
                                      <option value="">
                                        -- Pilih Bahan Baku dari Inventaris --
                                      </option>
                                      {deduplicatedIngredients.length > 0 ? (
                                        <optgroup label="Bahan Baku di Inventaris">
                                          {deduplicatedIngredients.map((inv) => (
                                            <option key={inv.id} value={inv.id}>
                                              {inv.name} (Stok: {inv.totalStock} {inv.unit}
                                              {inv.branchCount > 1
                                                ? ` · ${inv.branchCount} cabang`
                                                : ""}
                                              )
                                            </option>
                                          ))}
                                        </optgroup>
                                      ) : (
                                        <option value="" disabled>
                                          (Inventaris bahan baku kosong — silakan buat di Inventory HQ)
                                        </option>
                                      )}
                                      <option value="__custom__">
                                        Bahan Baku Manual / Lainnya
                                      </option>
                                    </select>
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                                    {/* Quantity */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-xs text-muted-foreground font-semibold">
                                        Qty:
                                      </span>
                                      <Input
                                        type="number"
                                        step="0.01"
                                        placeholder="Qty"
                                        value={r.quantity}
                                        onChange={(e) => {
                                          const updated = [...recipeItems];
                                          const cur = updated[idx];
                                          if (cur) {
                                            cur.quantity = Number(e.target.value) || 0;
                                            const matched = inventoryIngredients.find(
                                              (inv) => inv.id === cur.inventory_item_id,
                                            );
                                            if (matched && matched.cost_price && matched.cost_price > 0) {
                                              const invQty = convertRecipeToInventoryQuantity(
                                                cur.quantity,
                                                cur.unit,
                                                matched.unit,
                                                matched.yield_per_unit,
                                                matched.yield_unit,
                                              );
                                              cur.cost_estimate = Math.round(
                                                invQty * matched.cost_price,
                                              );
                                            }
                                            setRecipeItems(updated);
                                            const autoHpp = recalcRecipeHPP(updated, inventoryIngredients);
                                            if (autoHpp > 0) setCostPrice(autoHpp);
                                          }
                                        }}
                                        className="w-16 rounded-xl text-xs font-bold h-9"
                                      />
                                    </div>

                                    {/* Standard Unit Selector Dropdown */}
                                    <select
                                      value={r.unit}
                                      onChange={(e) => {
                                        const updated = [...recipeItems];
                                        const cur = updated[idx];
                                        if (cur) {
                                          cur.unit = e.target.value;
                                          const matched = inventoryIngredients.find((inv) => inv.id === cur.inventory_item_id);
                                          if (matched && matched.cost_price && matched.cost_price > 0) {
                                            const invQty = convertRecipeToInventoryQuantity(
                                              cur.quantity || 1,
                                              cur.unit,
                                              matched.unit,
                                              matched.yield_per_unit,
                                              matched.yield_unit,
                                            );
                                            cur.cost_estimate = Math.round(invQty * matched.cost_price);
                                          }
                                          setRecipeItems(updated);
                                          const autoHpp = recalcRecipeHPP(updated, inventoryIngredients);
                                          if (autoHpp > 0) setCostPrice(autoHpp);
                                        }
                                      }}
                                      className="h-9 w-24 rounded-xl border border-input bg-background px-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                    >
                                      <option value="pcs">pcs</option>
                                      <option value="gram">gram</option>
                                      <option value="ml">ml</option>
                                      <option value="pack">pack</option>
                                      <option value="lembar">lembar</option>
                                      <option value="porsi">porsi</option>
                                      {r.unit &&
                                        !["pcs", "gram", "ml", "pack", "lembar", "porsi"].includes(
                                          r.unit,
                                        ) && <option value={r.unit}>{r.unit}</option>}
                                    </select>

                                    {/* Estimasi Biaya BOM Bahan */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-xs text-muted-foreground font-semibold">
                                        Biaya:
                                      </span>
                                      <IndonesianPriceInput
                                        placeholder="0"
                                        prefix="Rp"
                                        value={
                                          r.cost_estimate && r.cost_estimate > 0
                                            ? r.cost_estimate
                                            : matchedInv && matchedInv.cost_price && matchedInv.cost_price > 0
                                              ? Math.round(
                                                  convertRecipeToInventoryQuantity(
                                                    r.quantity || 1,
                                                    r.unit,
                                                    matchedInv.unit,
                                                    matchedInv.yield_per_unit,
                                                    matchedInv.yield_unit,
                                                  ) * matchedInv.cost_price,
                                                )
                                              : 0
                                        }
                                        onChange={(val) => {
                                          const updated = [...recipeItems];
                                          const cur = updated[idx];
                                          if (cur) {
                                            cur.cost_estimate = val || 0;
                                            setRecipeItems(updated);
                                            const autoHpp = recalcRecipeHPP(updated, inventoryIngredients);
                                            if (autoHpp > 0) setCostPrice(autoHpp);
                                          }
                                        }}
                                        className="w-24 rounded-xl text-xs font-bold h-9"
                                      />
                                    </div>

                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        const updated = recipeItems.filter((_, i) => i !== idx);
                                        setRecipeItems(updated);
                                        const autoHpp = recalcRecipeHPP(updated, inventoryIngredients);
                                        setCostPrice(autoHpp);
                                      }}
                                      className="h-9 w-9 p-0 text-destructive rounded-xl shrink-0"
                                    >
                                      <Trash2 className="size-4" />
                                    </Button>
                                  </div>
                                </div>

                                {/* Inline Quick Fix if Ingredient Cost is Rp 0 */}
                                {matchedInv && (!matchedInv.cost_price || matchedInv.cost_price <= 0) && (
                                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted border border-border p-2.5 text-xs text-foreground/75">
                                    <AlertCircle className="size-4 shrink-0 text-foreground/75" />
                                    <span className="font-semibold">
                                      Harga beli 1 {matchedInv.unit} {matchedInv.name} belum diatur.
                                    </span>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[0.6875rem] font-bold">Harga 1 {matchedInv.unit}: Rp</span>
                                      <input
                                        type="number"
                                        placeholder="Contoh: 20000"
                                        value={quickFixCost[matchedInv.id] || ""}
                                        onChange={(e) =>
                                          setQuickFixCost({
                                            ...quickFixCost,
                                            [matchedInv.id]: Number(e.target.value) || 0,
                                          })
                                        }
                                        className="w-24 h-7 rounded-lg border border-input bg-background px-2 text-xs font-bold"
                                      />
                                      <span className="text-[0.6875rem] font-bold">Isi per 1 {matchedInv.unit}:</span>
                                      <input
                                        type="number"
                                        placeholder="Contoh: 20"
                                        value={quickFixYield[matchedInv.id] || ""}
                                        onChange={(e) =>
                                          setQuickFixYield({
                                            ...quickFixYield,
                                            [matchedInv.id]: Number(e.target.value) || 1,
                                          })
                                        }
                                        className="w-16 h-7 rounded-lg border border-input bg-background px-2 text-xs font-bold"
                                      />
                                      <span className="text-[0.6875rem] font-bold">{r.unit || "pcs"}</span>
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={quickFixLoading[matchedInv.id]}
                                        onClick={() =>
                                          handleQuickFixIngredient(
                                            matchedInv.id,
                                            matchedInv.unit,
                                            r.unit || "pcs",
                                          )
                                        }
                                        className="h-7 px-2.5 rounded-lg text-xs font-bold bg-primary hover:bg-muted text-white"
                                      >
                                        {quickFixLoading[matchedInv.id] ? "Menyimpan..." : "Simpan & Hitung"}
                                      </Button>
                                    </div>
                                  </div>
                                )}

                                {/* Manual ingredient name fallback input */}
                                {!r.inventory_item_id && (
                                  <div className="pt-1">
                                    <Input
                                      placeholder="Ketik Nama Bahan Baku Manual..."
                                      value={r.ingredient_name}
                                      onChange={(e) => {
                                        const updated = [...recipeItems];
                                        const cur = updated[idx];
                                        if (cur) {
                                          cur.ingredient_name = e.target.value;
                                          setRecipeItems(updated);
                                        }
                                      }}
                                      className="rounded-xl text-xs bg-muted/20"
                                    />
                                  </div>
                                )}

                                {/* Compact Stock & Conversion Tag */}
                                {matchedInv && (
                                  <div className="flex items-center gap-2 pt-0.5 text-xs">
                                    <span className="inline-flex items-center gap-1 font-medium text-muted-foreground bg-muted/60 px-2 py-0.5 rounded-md">
                                      Stok: {matchedInv.stock} {matchedInv.unit}
                                      {matchedInv.yield_per_unit && matchedInv.yield_per_unit > 1
                                        ? ` (1 ${matchedInv.unit} = ${matchedInv.yield_per_unit} ${matchedInv.yield_unit || r.unit})`
                                        : ""}
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Footer Controls: Fixed Bottom */}
              <div className="shrink-0 flex items-center justify-between border-t border-border p-4 px-6 bg-card/95 backdrop-blur-md">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setItemModalOpen(false)}
                  className="rounded-2xl"
                >
                  Batal
                </Button>
                <div className="flex items-center gap-2">
                  {editingItemId ? (
                    <>
                      <Button
                        type="submit"
                        disabled={submitting || uploadingImage}
                        className="rounded-2xl font-bold shadow-brand gap-2 text-white"
                        style={{ background: "linear-gradient(180deg, #007D10 0%, #01420F 100%)" }}
                      >
                        {submitting && <RefreshCw className="size-4 animate-spin" />}
                        Simpan Menu Ini
                      </Button>
                      <Button
                        type="button"
                        disabled={submitting || uploadingImage}
                        onClick={() => {
                          setBatchSaveAck(false);
                          setBatchSaveOpen(true);
                        }}
                        className="rounded-2xl font-bold gap-2 border border-[#01420F] text-[#02060E] bg-white hover:bg-[#007D10]/10"
                      >
                        Simpan ke Semua Menu
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="submit"
                      disabled={submitting || uploadingImage}
                      className="rounded-2xl font-bold shadow-brand gap-2"
                    >
                      {submitting && <RefreshCw className="size-4 animate-spin" />}
                      Buat Menu Hidangan
                    </Button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DEDICATED IMAGE EDITOR MODAL (CROP, ASPECT RATIO, ZOOM, ROTATE, PAN) */}
      {isPhotoEditorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md animate-in fade-in">
          <div className="relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-[2.5rem] border border-border bg-card shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border p-5 bg-muted/20">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <ImageIcon className="size-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black">Editor Foto Menu & Framing POS</h3>
                  <p className="text-xs text-muted-foreground">
                    Atur crop, rasio aspek, zoom in/out, pan posisi framing, dan rotasi hidangan
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPhotoEditorOpen(false)}
                className="rounded-full p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-5" />
              </button>
            </div>

            {/* Editor Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Interactive 1:1 POS Canvas with Direct Drag, Mouse Wheel Zoom & Touch Support */}
              <div className="flex flex-col items-center justify-center space-y-3">
                <MenuPhotoFrame
                  ref={canvasRef}
                  src={editorImageUrl || null}
                  alt="Preview 1:1 POS Card"
                  framing={{
                    x: editorCropPosition.x,
                    y: editorCropPosition.y,
                    zoom: editorZoom,
                    rotation: editorRotation,
                  }}
                  className="size-64 sm:size-72 shrink-0 rounded-3xl border-2 border-primary/50 shadow-2xl transition-all cursor-grab active:cursor-grabbing touch-none ring-4 ring-primary/10"
                  imageClassName="transition-transform duration-75"
                  placeholder={
                    <div className="flex h-full w-full flex-col items-center justify-center p-4 text-center text-zinc-500">
                      <ImageIcon className="size-10 mb-2 opacity-50" />
                      <p className="text-xs font-bold">Belum ada gambar yang dipilih</p>
                      <p className="text-xs mt-1 text-zinc-400">
                        Pilih file atau masukkan URL gambar di bawah
                      </p>
                    </div>
                  }
                  onPointerDown={(e) => {
                    if (e.button !== 0 && e.pointerType === "mouse") return;
                    setIsCanvasDragging(true);
                    dragStartPos.current = {
                      x: e.clientX,
                      y: e.clientY,
                      cropX: editorCropPosition.x,
                      cropY: editorCropPosition.y,
                    };
                    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!isCanvasDragging) return;
                    const dx = e.clientX - dragStartPos.current.x;
                    const dy = e.clientY - dragStartPos.current.y;
                    const rect = canvasRef.current?.getBoundingClientRect();
                    const sens = rect ? 100 / rect.width : 0.35;
                    const nextX = Math.max(
                      0,
                      Math.min(100, Math.round(dragStartPos.current.cropX + dx * sens)),
                    );
                    const nextY = Math.max(
                      0,
                      Math.min(100, Math.round(dragStartPos.current.cropY + dy * sens)),
                    );
                    setEditorCropPosition({ x: nextX, y: nextY });
                  }}
                  onPointerUp={(e) => {
                    setIsCanvasDragging(false);
                    try {
                      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
                    } catch {}
                  }}
                  onPointerCancel={(e) => {
                    setIsCanvasDragging(false);
                    try {
                      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
                    } catch {}
                  }}
                  onDoubleClick={() => {
                    setEditorCropPosition({ x: 50, y: 50 });
                    setEditorZoom(1.0);
                    setEditorRotation(0);
                    toast.info("Posisi foto direset ke tengah (1.0x, 0°, 50%/50%)");
                  }}
                >
                  {/* 1:1 Grid Overlay (Rule of Thirds) */}
                  <div className="pointer-events-none absolute inset-0 border border-white/20">
                    <div className="absolute inset-x-0 top-1/3 border-b border-white/10" />
                    <div className="absolute inset-x-0 top-2/3 border-b border-white/10" />
                    <div className="absolute inset-y-0 left-1/3 border-r border-white/10" />
                    <div className="absolute inset-y-0 left-2/3 border-r border-white/10" />
                  </div>

                  {/* Corner indicator */}
                  <div className="absolute bottom-2 left-2 rounded-md bg-black/80 px-2 py-0.5 text-xs font-bold text-white backdrop-blur-md border border-white/10">
                    1:1 POS Card | X: {editorCropPosition.x}% Y: {editorCropPosition.y}% | Zoom:{" "}
                    {Math.round(editorZoom * 100)}% | Rotasi: {editorRotation}°
                  </div>
                </MenuPhotoFrame>
              </div>

              {/* Source Controls: Upload or URL */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                <span className="text-xs font-bold text-muted-foreground block">
                  Sumber Gambar Hidangan
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-primary/50 bg-primary/5 px-4 py-2.5 text-xs font-bold text-primary cursor-pointer hover:bg-primary/10 transition-colors">
                    <Upload className="size-4" />
                    <span>{uploadingImage ? "Mengunggah..." : "Unggah File Foto"}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleEditorImageUpload}
                      disabled={uploadingImage}
                      className="hidden"
                    />
                  </label>

                  <div className="flex gap-1.5">
                    <Input
                      placeholder="Atau tempel URL gambar..."
                      value={editorUrlInput}
                      onChange={(e) => setEditorUrlInput(e.target.value)}
                      className="rounded-xl text-xs h-9 flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        if (!editorUrlInput.trim()) {
                          toast.error("Masukkan URL gambar terlebih dahulu");
                          return;
                        }
                        const url = editorUrlInput.trim();
                        setEditorImageUrl(url);
                        setEditorZoom(1.0);
                        setEditorRotation(0);
                        setEditorCropPosition({ x: 50, y: 50 });
                        toast.success("URL gambar diterapkan ke editor 1:1");
                      }}
                      className="rounded-xl text-xs font-bold h-9"
                    >
                      Pakai
                    </Button>
                  </div>
                </div>
              </div>

              {/* Manual Alternative Controls (Sliders & Rotation) */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-4">
                <div className="flex items-center justify-between border-b border-border/50 pb-2">
                  <span className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                    <Move className="size-3.5" />
                    Kontrol Manual Slider & Rotasi (Alternatif)
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditorCropPosition({ x: 50, y: 50 })}
                    className="h-6 rounded-lg text-xs font-bold text-primary hover:bg-primary/10"
                  >
                    Tengahkan (50%, 50%)
                  </Button>
                </div>

                {/* Position X and Y Sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[0.6875rem] text-muted-foreground">
                      <span>Posisi X (Geser Kiri/Kanan):</span>
                      <span className="font-bold">{editorCropPosition.x}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={editorCropPosition.x}
                      onChange={(e) =>
                        setEditorCropPosition((prev) => ({ ...prev, x: Number(e.target.value) }))
                      }
                      className="w-full accent-primary cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[0.6875rem] text-muted-foreground">
                      <span>Posisi Y (Geser Atas/Bawah):</span>
                      <span className="font-bold">{editorCropPosition.y}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={editorCropPosition.y}
                      onChange={(e) =>
                        setEditorCropPosition((prev) => ({ ...prev, y: Number(e.target.value) }))
                      }
                      className="w-full accent-primary cursor-pointer"
                    />
                  </div>
                </div>

                {/* Zoom & Rotation Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border/50">
                  {/* Zoom Slider */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <ZoomIn className="size-3.5" />
                        Zoom Foto
                      </span>
                      <span className="text-primary font-black">
                        {Math.round(editorZoom * 100)}%
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setEditorZoom((prev) => Math.max(1.0, Number((prev - 0.1).toFixed(2))))
                        }
                        className="size-8 p-0 rounded-lg shrink-0"
                      >
                        <ZoomOut className="size-3.5" />
                      </Button>
                      <input
                        type="range"
                        min="1.0"
                        max="3.0"
                        step="0.05"
                        value={editorZoom}
                        onChange={(e) => setEditorZoom(Number(e.target.value))}
                        className="flex-1 accent-primary cursor-pointer"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setEditorZoom((prev) => Math.min(3.0, Number((prev + 0.1).toFixed(2))))
                        }
                        className="size-8 p-0 rounded-lg shrink-0"
                      >
                        <ZoomIn className="size-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Rotation Button */}
                  <div className="space-y-2 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-xs font-bold text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <RotateCw className="size-3.5" />
                        Rotasi Hidangan
                      </span>
                      <span className="text-primary font-black">{editorRotation}°</span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditorRotation((prev) => (prev + 90) % 360)}
                      className="w-full rounded-xl text-xs font-bold gap-2 h-9"
                    >
                      <RotateCw className="size-4" />
                      Putar 90° Clockwise
                    </Button>
                  </div>
                </div>
              </div>

              {/* Reset to Default */}
              <div className="text-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditorAspectRatio("1:1");
                    setEditorZoom(1.0);
                    setEditorRotation(0);
                    setEditorCropPosition({ x: 50, y: 50 });
                    toast.info("Posisi foto direset ke tengah (1.0x, 0°, 50%/50%)");
                  }}
                  className="rounded-xl text-xs text-muted-foreground hover:text-foreground"
                >
                  Reset Posisi ke Tengah
                </Button>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-border p-4 bg-muted/20">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsPhotoEditorOpen(false)}
                className="rounded-xl text-xs"
              >
                Batal
              </Button>
              <Button
                type="button"
                onClick={handleSavePhotoEditor}
                className="rounded-xl text-xs font-bold shadow-brand gap-1.5"
              >
                <Check className="size-4" />
                Terapkan Foto ke Menu
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: CATEGORY MANAGEMENT MODAL (BUG 1 FIX) */}
      {categoryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg rounded-[2rem] border border-border bg-card shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between border-b border-border p-5 bg-muted/20">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Layers className="size-5" />
                </div>
                <div>
                  <h2 className="text-lg font-black">Kelola Kategori Menu</h2>
                  <p className="text-xs text-muted-foreground">Kategorisasi menu hidangan Anda</p>
                </div>
              </div>
              <button
                onClick={() => setCategoryModalOpen(false)}
                className="rounded-full p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-y-auto space-y-5">
              {/* Form Tambah Kategori */}
              <form
                onSubmit={handleCreateCategory}
                className="rounded-2xl border border-primary/20 bg-primary/5 p-3.5 space-y-3"
              >
                <span className="text-xs font-bold text-primary block">Tambah Kategori Baru</span>
                <div className="flex gap-2">
                  <Input
                    placeholder="Nama Kategori (cth: Minuman Dingin)"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    className="rounded-xl text-xs"
                    required
                  />
                  <select
                    value={newCatStation}
                    onChange={(e) => setNewCatStation(e.target.value === "bar" ? "bar" : "kitchen")}
                    aria-label="Stasiun KDS kategori"
                    className="h-9 shrink-0 rounded-xl border border-input bg-background px-2 text-xs"
                  >
                    <option value="kitchen">Dapur / Kitchen</option>
                    <option value="bar">Bar / Minuman</option>
                  </select>
                  <Button
                    type="submit"
                    disabled={catSubmitting}
                    className="rounded-xl text-xs font-bold shrink-0"
                  >
                    {catSubmitting ? "..." : "Tambah"}
                  </Button>
                </div>
              </form>

              {/* Daftar Kategori */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-muted-foreground block">
                  Kategori Terdaftar ({categories.length})
                </span>
                <div className="divide-y divide-border/60 rounded-2xl border border-border bg-background overflow-hidden">
                  {categories.length === 0 ? (
                    <div className="p-8 text-center text-xs text-muted-foreground">
                      Belum ada kategori yang dibuat. Silakan tambahkan kategori baru di atas.
                    </div>
                  ) : (
                    categories.map((cat) => {
                      const isEditing = editingCatId === cat.id;

                      return (
                        <div key={cat.id} className="p-3 flex items-center justify-between gap-2">
                          {isEditing ? (
                            <div className="flex-1 flex items-center gap-2">
                              <Input
                                value={editCatName}
                                onChange={(e) => setEditCatName(e.target.value)}
                                className="rounded-xl text-xs h-8"
                                autoFocus
                              />
                              <select
                                value={editCatStation}
                                onChange={(e) =>
                                  setEditCatStation(e.target.value === "bar" ? "bar" : "kitchen")
                                }
                                aria-label="Stasiun KDS kategori"
                                className="h-8 rounded-xl border border-input bg-background px-2 text-xs"
                              >
                                <option value="kitchen">Dapur</option>
                                <option value="bar">Bar</option>
                              </select>
                              <Button
                                size="sm"
                                onClick={() => handleUpdateCategory(cat.id)}
                                className="h-8 rounded-xl text-xs font-bold"
                              >
                                Simpan
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setEditingCatId(null)}
                                className="h-8 rounded-xl text-xs"
                              >
                                Batal
                              </Button>
                            </div>
                          ) : (
                            <>
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <p className="font-bold text-xs">{cat.name}</p>
                                  <span className="text-[0.625rem] text-muted-foreground">
                                    {cat.kds_station === "bar" ? "Bar" : "Dapur"}
                                  </span>
                                  {isSystemCategory(cat) ? (
                                    <span className="rounded-md bg-muted text-foreground/75 border border-border px-1.5 py-0.5 text-xs font-bold">
                                      System
                                    </span>
                                  ) : (
                                    <span className="rounded-md bg-muted text-foreground/75 border border-border px-1.5 py-0.5 text-xs font-bold">
                                      User
                                    </span>
                                  )}
                                </div>
                                {cat.description && (
                                  <p className="text-xs text-muted-foreground">
                                    {cat.description}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setEditingCatId(cat.id);
                                    setEditCatName(cat.name);
                                    setEditCatDesc(cat.description || "");
                                    setEditCatStation(cat.kds_station === "bar" ? "bar" : "kitchen");
                                  }}
                                  className="h-7 w-7 p-0 rounded-lg text-muted-foreground hover:text-foreground"
                                  title="Edit Kategori"
                                >
                                  <Edit2 className="size-3" />
                                </Button>
                                {!isSystemCategory(cat) && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleDeleteCategory(cat.id, cat.name)}
                                    className="h-7 w-7 p-0 rounded-lg text-destructive hover:bg-destructive/10"
                                    title="Hapus Kategori"
                                  >
                                    <Trash2 className="size-3" />
                                  </Button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="border-t border-border p-4 bg-muted/20 text-right">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCategoryModalOpen(false)}
                className="rounded-xl text-xs"
              >
                Selesai
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: QUICK OUTLET AVAILABILITY MODAL */}
      {quickOutletModalOpen && quickOutletItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-lg rounded-[2rem] border border-border bg-card shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between border-b border-border p-5 bg-muted/20">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-muted text-foreground/70">
                  <Store className="size-5" />
                </div>
                <div>
                  <h2 className="text-lg font-black">Ketersediaan Cabang</h2>
                  <p className="text-xs text-muted-foreground">Menu: {quickOutletItem.name}</p>
                </div>
              </div>
              <button
                onClick={() => setQuickOutletModalOpen(false)}
                className="rounded-full p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-y-auto space-y-3">
              <div className="divide-y divide-border rounded-2xl border border-border bg-background overflow-hidden">
                {outletAssignments.map((oa, idx) => (
                  <div key={oa.outlet_id} className="p-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          const updated = [...outletAssignments];
                          const target = updated[idx];
                          if (target) {
                            target.available = !target.available;
                            setOutletAssignments(updated);
                          }
                        }}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                          oa.available ? "bg-emerald-500" : "bg-muted"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                            oa.available ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </button>
                      <span className="font-bold text-xs">{oa.outlet_name}</span>
                    </div>

                    <span
                      className={`text-xs font-semibold ${oa.available ? "text-emerald-600" : "text-muted-foreground"}`}
                    >
                      {oa.available ? "Tersedia" : "Non-aktif"}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-border p-4 bg-muted/20 flex items-center justify-between">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setQuickOutletModalOpen(false)}
                className="rounded-xl text-xs"
              >
                Batal
              </Button>
              <Button
                size="sm"
                onClick={handleSaveQuickOutlet}
                disabled={quickOutletSaving}
                className="rounded-xl text-xs font-bold gap-1.5"
              >
                {quickOutletSaving && <RefreshCw className="size-3.5 animate-spin" />}
                Simpan Ketersediaan
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: DELETE CONFIRMATION MODAL */}

      {batchSaveOpen && editingItemId && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#02060E]/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[#01420F]/30 bg-white p-6 shadow-2xl text-[#02060E]">
            <h3 className="text-lg font-black">Terapkan ke Semua Menu?</h3>
            <p className="mt-2 text-sm text-[#02060E]/80">
              Varian, modifier, add-on, dan resep dari menu ini akan disalin ke menu berikut:
            </p>
            <ul className="mt-3 max-h-40 overflow-y-auto rounded-xl border border-[#01420F]/20 bg-[#007D10]/5 p-3 text-xs space-y-1">
              {items
                .filter((i) => i.id !== editingItemId)
                .map((i) => (
                  <li key={i.id} className="font-medium">
                    {i.name}
                  </li>
                ))}
            </ul>
            <label className="mt-4 flex items-start gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 accent-[#007D10]"
                checked={batchSaveAck}
                onChange={(e) => setBatchSaveAck(e.target.checked)}
              />
              <span>Saya mengerti konfigurasi ini akan ditimpa di semua menu di atas.</span>
            </label>
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-2xl"
                onClick={() => setBatchSaveOpen(false)}
              >
                Batal
              </Button>
              <Button
                type="button"
                disabled={!batchSaveAck || submitting}
                className="rounded-2xl font-bold text-white"
                style={{ background: "linear-gradient(180deg, #007D10 0%, #01420F 100%)" }}
                onClick={() => {
                  try {
                    window.sessionStorage.setItem("kebabs_batch_menu_apply", "1");
                  } catch {}
                  setBatchSaveOpen(false);
                  triggerBatchMenuSave();
                }}
              >
                Ya, Terapkan
              </Button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-sm rounded-[2rem] border border-border bg-card p-6 shadow-2xl text-center">
            <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive mb-3">
              <AlertTriangle className="size-6" />
            </div>
            <h3 className="text-lg font-black">Hapus Menu Hidangan?</h3>
            <p className="text-xs text-muted-foreground mt-1">
              Menu <span className="font-bold text-foreground">"{deleteTarget.name}"</span> akan
              dihapus dari daftar menu dan POS.
            </p>

            <div className="mt-6 flex items-center justify-center gap-2">
              <Button
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                className="rounded-2xl"
              >
                Batal
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteConfirm}
                disabled={deleting}
                className="rounded-2xl font-bold"
              >
                {deleting ? "Menghapus..." : "Ya, Hapus Menu"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
