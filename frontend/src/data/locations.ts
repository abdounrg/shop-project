import communeRecords from './algeria-communes.json';
import wilayaRecords from './algeria-wilayas.json';

export interface WilayaOption {
  code: string;
  name: string;
  name_ar: string;
}

export interface CommuneOption {
  code: string;
  wilaya_code: string;
  name_fr: string;
  name_ar: string;
}

export const wilayas: WilayaOption[] = wilayaRecords.map((wilaya) => ({
  code: wilaya.code,
  name: wilaya.name_fr,
  name_ar: wilaya.name_ar,
}));

export const communesByWilaya: ReadonlyMap<string, CommuneOption[]> = (() => {
  const grouped = new Map<string, CommuneOption[]>();
  for (const commune of communeRecords) {
    const wilayaCode = String(commune.wilaya_code).padStart(2, '0');
    const list = grouped.get(wilayaCode) ?? [];
    list.push({
      code: commune.code,
      wilaya_code: wilayaCode,
      name_fr: commune.name_fr,
      name_ar: commune.name_ar,
    });
    grouped.set(wilayaCode, list);
  }
  for (const list of grouped.values()) list.sort((a, b) => a.name_fr.localeCompare(b.name_fr, 'fr'));
  return grouped;
})();
