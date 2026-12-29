import { ArrowDownUp } from "lucide-react";
import React from "react";

import routes from "./routes";

const manifest = {
  plugin: "care_plugtest",
  routes,
  extends: [],
  components: {},
  // Facility Settings menu; care_fe prefixes the url with /facility/:facilityId/
  facilitySettingsNavItems: [
    {
      id: "care_imports.facility_data",
      section: "Data",
      name: "Import / Export",
      url: "settings/data",
      icon: React.createElement(ArrowDownUp, { className: "size-4" }),
    },
  ],
  adminNavItems: [
    {
      id: "care_imports.data",
      name: "Import / Export",
      url: "/admin/data",
      icon: React.createElement(ArrowDownUp, { className: "size-4" }),
    },
  ],
  encounterTabs: {},
};

export default manifest;
