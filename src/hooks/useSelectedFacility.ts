import { useState } from "react";

const KEY = "care_imports.selectedFacilityId";

/**
 * Facility picked on the data page. Kept in session storage so it survives
 * switching between Import and Export, which mount different layouts.
 */
export function useSelectedFacility() {
  const [facilityId, setFacilityIdState] = useState(
    () => sessionStorage.getItem(KEY) ?? "",
  );
  const setFacilityId = (id: string) => {
    sessionStorage.setItem(KEY, id);
    setFacilityIdState(id);
  };
  return [facilityId, setFacilityId] as const;
}
