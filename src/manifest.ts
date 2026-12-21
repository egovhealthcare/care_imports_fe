import { ArrowDownUp } from "lucide-react";
import React from "react";

import routes from "./routes";

const manifest = {
  plugin: "care_plugtest",
  routes,
  extends: [],
  components: {},
  // Facility sidebar; care_fe prefixes the url with /facility/:facilityId/
  navItems: [
    {
      id: "care_imports.facility_data",
      name: "Import / Export",
      url: "data",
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
