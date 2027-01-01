const STANDARD_SECTION_INFO = {
  VIP: { label: "VIP", color: "vip", description: "Premium experience" },
  PREMIUM: { label: "Premium", color: "premium", description: "Enhanced seating" },
  REGULAR: { label: "Regular", color: "regular", description: "Standard seating" },
};

export function getVenueSectionName(section) {
  return typeof section === "string" && section.trim()
    ? section.trim()
    : "Other";
}

export function getVenueSections(seats) {
  return [...new Set(seats.map((seat) => getVenueSectionName(seat?.section)))];
}

export function getVenueSectionInfo(sectionName) {
  const normalizedName = getVenueSectionName(sectionName);
  const standardInfo = STANDARD_SECTION_INFO[normalizedName.toUpperCase()];
  if (standardInfo) return standardInfo;

  return {
    label: normalizedName,
    color: "custom",
    description: "Custom venue section",
  };
}
