export const productTypesBySource = {
  milk: {
    milk: { label: 'حليب', art: 'milk', category: 'milk' },
    cheese: { label: 'جبن', art: 'cheese', category: 'dairy' },
    laban: { label: 'لبن', art: 'yogurt', category: 'dairy' },
    yogurt: { label: 'روب', art: 'yogurt', category: 'dairy' },
    labneh: { label: 'لبنة', art: 'yogurt', category: 'dairy' },
    ghee: { label: 'سمن', art: 'ghee', category: 'dairy' },
    butter: { label: 'زبدة', art: 'yogurt', category: 'dairy' },
    cream: { label: 'قشطة', art: 'yogurt', category: 'dairy' },
  },
  slaughter: {
    whole_carcass: { label: 'ذبيحة كاملة', art: 'carcass', category: 'meat' },
    half_carcass: { label: 'نصف ذبيحة', art: 'carcass', category: 'meat' },
    quarter_carcass: { label: 'ربع ذبيحة', art: 'carcass', category: 'meat' },
    bone_in_meat: { label: 'لحم بالعظم', art: 'bone-in', category: 'meat' },
    boneless_meat: { label: 'لحم بدون عظم', art: 'meat', category: 'meat' },
    fat: { label: 'شحم (ليّة)', art: 'fat', category: 'meat' },
    bones: { label: 'عظم', art: 'bone-in', category: 'meat' },
    liver: { label: 'كبد', art: 'liver', category: 'meat' },
    tripe: { label: 'كرش', art: 'carcass', category: 'meat' },
    offal: { label: 'أحشاء', art: 'carcass', category: 'meat' },
  },
  manure: {
    compost: { label: 'سماد', art: 'compost', category: 'compost' },
  },
};

export const productTypes = { ...productTypesBySource.milk, ...productTypesBySource.slaughter, ...productTypesBySource.manure };
