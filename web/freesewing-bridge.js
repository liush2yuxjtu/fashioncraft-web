// Bridge between FreeSewing.js (MIT) parametric sewing patterns and FashionCraft
// GarmentTemplate v2 JSON for 2D/3D CPU VBD+OGC cloth simulation in WebAssembly.

import { Aaron, Sven, Teagan } from "./vendor/freesewing.bundle.mjs";

const MM_TO_M = 0.001;
// At dt = 1/60 s, 60 steps = 1.0 s of physical time so the 0.25 -> 0.60 -> 1.00
// seam stiffness ramp completes (at 0.75 s) and gravity drapes the hem smoothly.
export const FREESEWING_DRAPE_STEPS = 60;

// Approximate physical fabric presets matching FashionCraft's SI material units.
export const FABRIC_LIBRARY = {
  jersey: {
    id: "jersey",
    name: "Cotton-blend jersey (approx.)",
    properties: {
      warp: 546.5,
      weft: 181.1,
      shear: 25.0,
      compression_ratio: 0.15,
      compression_transition: 0.005,
      bend_warp: 1.5e-5,
      bend_weft: 1.0e-5,
      density: 0.187,
      thickness: 0.0006,
    },
    roughness: 0.82,
  },
  french_terry: {
    id: "french_terry",
    name: "Heavy French terry knit (approx.)",
    properties: {
      warp: 820.0,
      weft: 360.0,
      shear: 45.0,
      compression_ratio: 0.18,
      compression_transition: 0.005,
      bend_warp: 4.5e-5,
      bend_weft: 3.2e-5,
      density: 0.31,
      thickness: 0.0011,
    },
    roughness: 0.88,
  },
  rib_knit: {
    id: "rib_knit",
    name: "Fine rib-knit cotton (approx.)",
    properties: {
      warp: 480.0,
      weft: 145.0,
      shear: 22.0,
      compression_ratio: 0.14,
      compression_transition: 0.005,
      bend_warp: 1.8e-5,
      bend_weft: 1.2e-5,
      density: 0.21,
      thickness: 0.0007,
    },
    roughness: 0.8,
  },
};

export const FREESEWING_DESIGNS = [
  {
    id: "teagan",
    label: "Teagan Fitted T-Shirt",
    author: "FreeSewing (MIT)",
    description:
      "Fitted short-sleeve knit T-shirt drafted from live body measurements with curved armscyes and set-in sleeves.",
    defaultFabric: "jersey",
    defaultColor: [30, 56, 98],
    fixedOptions: { necklineWidth: 0.2 },
    options: [
      { key: "chestEase", label: "Chest ease", min: 0.02, max: 0.25, step: 0.01, default: 0.08, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "necklineDepth", label: "Neckline depth", min: 0.15, max: 0.4, step: 0.01, default: 0.22, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "sleeveLength", label: "Sleeve length", min: 0.2, max: 0.55, step: 0.02, default: 0.36, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "lengthBonus", label: "Length bonus", min: -0.05, max: 0.25, step: 0.01, default: 0.15, fmt: (v) => `${Math.round(v * 100)}%` },
    ],
  },
  {
    id: "aaron",
    label: "Aaron Ribbed Tank Top",
    author: "FreeSewing (MIT)",
    description:
      "Athletic A-shirt with deeply scooped armholes and neckline. Two symmetrical panels that sew and drape rapidly.",
    omittedPieces: ["arm bindings", "neck binding"],
    defaultFabric: "rib_knit",
    defaultColor: [188, 62, 46],
    fixedOptions: { hipsEase: 0.06, lengthBonus: 0.1 },
    options: [
      { key: "chestEase", label: "Chest ease", min: 0.0, max: 0.18, step: 0.01, default: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "armholeDrop", label: "Armhole drop", min: 0.05, max: 0.35, step: 0.02, default: 0.15, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "necklineDrop", label: "Neckline drop", min: 0.1, max: 0.35, step: 0.02, default: 0.2, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "shoulderStrapWidth", label: "Strap width", min: 0.1, max: 0.4, step: 0.02, default: 0.18, fmt: (v) => `${Math.round(v * 100)}%` },
    ],
  },
  {
    id: "sven",
    label: "Sven Crewneck Sweatshirt",
    author: "FreeSewing (MIT)",
    description:
      "Classic long-sleeve crewneck sweatshirt in heavy French terry with full-length unribbed hem and set-in sleeves.",
    omittedPieces: ["neckband", "ribbed cuffs", "ribbed waistband"],
    defaultFabric: "french_terry",
    defaultColor: [44, 68, 58],
    fixedOptions: { ribbing: false, hipsEase: 0.08 },
    options: [
      { key: "chestEase", label: "Chest ease", min: 0.06, max: 0.25, step: 0.01, default: 0.12, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "bicepsEase", label: "Biceps ease", min: 0.06, max: 0.25, step: 0.01, default: 0.14, fmt: (v) => `${Math.round(v * 100)}%` },
      { key: "lengthBonus", label: "Length bonus", min: 0.0, max: 0.3, step: 0.01, default: 0.15, fmt: (v) => `${Math.round(v * 100)}%` },
    ],
  },
];

// Official FreeSewing (MIT) technical line drawings for the bundled designs.
export const FREESEWING_LINEART = {
  teagan: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="-2 0 90 90" stroke-width="1.35" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path stroke-dasharray="0.6,0.4" stroke-width="0.5" d="M 54.584904,4.0137479 C 51.407545,6.6387691 46.596054,6.6410307 42.797276,6.7364187 38.998506,6.8318448 35.253233,6.5680491 32.090083,4.4056922 m 23.7707,-1.7487673 c -0.226967,1.3805877 -0.70758,2.4055001 -1.257793,3.4129229 -1.79755,3.2911993 -6.2235,5.4814032 -12.292379,5.4814032 -6.068878,0 -9.926077,-3.6731567 -10.937556,-5.6930103 C 30.676675,4.4676188 30.681427,3.9597594 30.573789,2.6569249 M 67.360442,83.637596 c -12.880611,1.343127 -33.90761,0.952872 -46.856766,0.02596 M 81.589265,35.722268 67.074634,38.175524 M 5.9038296,36.171725 19.405882,38.576654"/><path opacity="0.32" d="M 70.604927,7.8173242 C 65.467797,19.5193 64.584133,27.06187 65.368485,32.535438 M 15.896282,7.8173242 C 21.033411,19.5193 22.087929,26.927052 21.303578,32.400621"/><path d="M 54.849304,2.6569249 C 51.498412,5.080635 46.631917,5.0712645 42.523261,5.1686755 38.414617,5.2660102 34.386724,4.7308408 31.585268,2.6569249 M 18.601133,6.1964535 C 18.059196,6.3529524 16.917532,6.7591626 15.896282,7.8173242 10.817273,19.976317 7.9895978,25.631963 5.2511921,38.499302 l 13.4772069,2.282212 2.57518,-8.380894 c -0.556419,16.573489 -0.820761,53.949473 -0.820761,53.949473 18.517936,1.450282 28.387462,1.14069 47.062271,0.268834 0,0 -2.371454,-36.98114 -2.176604,-54.083481 l 2.298993,7.599865 14.499934,-2.469782 C 79.159569,23.828122 76.609669,19.261934 70.604927,7.8173242 69.583693,6.7591626 68.442017,6.3527616 67.900088,6.1964535 L 54.849304,2.6569249 C 54.572522,5.8486492 50.410016,10.491775 42.613516,10.44712 35.304224,10.405256 31.86586,5.880341 31.585268,2.6569249 Z"/></svg>`,
  aaron: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="-23 0 119 119" stroke-width="1.6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path stroke-dasharray="0.6,0.4" stroke-width="0.6" d="m2.6292 110.88c0.63236 0.09 2.8764 0.43138 3.514 0.51605 10.485 1.4129 20.582 1.9817 30.207 1.9182h1.6774c9.6256 0.0635 19.719-0.50536 30.207-1.9182 1.0372-0.14023 2.069-0.28575 3.093-0.43921m-9.9665-107.51c-0.20109 1.8706-0.62209 5.9021-0.86022 8.63-0.46831 5.3208-0.5371 7.4242-0.55827 8.1518-0.12964 4.5614-0.17992 6.9003 0.55827 9.6811 0.4789 1.8018 1.053 3.8814 2.7861 6.1145 0.36248 0.46567 2.196 2.7728 5.5748 4.5852 0.75407 0.40481 1.8246 0.91658 2.4693 1.1012m-58.791-38.15c0.20109 1.8706 0.62209 5.7878 0.86022 8.5157 0.46831 5.3208 0.5371 7.4242 0.55827 8.1518 0.12964 4.5614 0.17991 6.9003-0.55827 9.6811-0.4789 1.8018-1.053 3.8814-2.7861 6.1145-0.36247 0.46567-2.196 2.7728-5.5748 4.5852-0.75406 0.40481-1.9396 0.90647-2.4873 1.1234m0.11863 70.162c0.63235 0.09 2.7735 0.37423 3.4111 0.45889 10.485 1.4129 20.582 1.9817 30.207 1.9182h1.6775c9.6255 0.0635 19.719-0.50535 30.207-1.9182 1.0372-0.14023 2.069-0.28575 3.093-0.4392m-15.352-109.64c-0.65352 4.5191-2.724 14.228-2.8802 14.77-0.0979 0.33602-0.12965 0.59531-0.30956 0.87842-0.25136 0.39952-0.58738 0.61912-0.77259 0.73289-9.0341 4.359-22.81 4.5807-30.194 0-0.1852-0.11641-0.52122-0.33337-0.77258-0.73289-0.17992-0.28575-0.21167-0.5424-0.30956-0.87842-0.17727-0.60589-2.659-12.398-2.995-14.716m36.052 2.1867c-9.6445 4.951-24.147 4.747-33.635 0"/><path opacity="0.28" d="m4.3282 54.821c0.10055 1.487 0.17728 2.9792 0.19844 4.4688 0.0185 1.4896-8e-3 2.9818-0.0926 4.4741-0.0953 1.4922-0.24342 2.9792-0.47361 4.4556-0.22489 1.4764-0.52916 2.9395-0.91281 4.3815 0.18256-1.4817 0.34925-2.958 0.50271-4.4344 0.14552-1.4764 0.27252-2.9554 0.35719-4.4344 0.0953-1.479 0.14552-2.9633 0.20902-4.4503l0.082-2.2304c0.045-0.74083 0.0714-1.487 0.12964-2.2304zm1.8494 50.21c4.7837-0.42069 9.652-0.26194 14.38 0.73025 2.3627 0.46831 4.6964 1.0345 7.0458 1.5134 2.3495 0.48948 4.7069 0.93398 7.0697 1.3652 2.3574 0.44714 4.7202 0.84402 7.1014 1.1139 2.3866 0.28046 4.7678 0.54769 7.1596 0.67469 2.3892 0.12965 4.789 0.0714 7.1755-0.15081 2.3892-0.20638 4.7598-0.59531 7.1067-1.1218-2.3151 0.64293-4.6884 1.0848-7.0776 1.3811-2.3918 0.27517-4.8075 0.381-7.2205 0.29898-2.413-0.0635-4.8075-0.34925-7.1967-0.60325-2.3945-0.25665-4.7784-0.64029-7.1438-1.0742-2.3627-0.44714-4.7228-0.90752-7.075-1.4155-2.3522-0.50535-4.6937-1.0583-7.03-1.5875-1.1695-0.25665-2.3442-0.48683-3.5295-0.65881-1.1827-0.17463-2.376-0.28575-3.5719-0.37571-2.3892-0.17992-4.7943-0.19579-7.194-0.09zm6.1172-19.913c1.7648-0.69585 3.5745-1.2859 5.4001-1.8098 1.8309-0.51329 3.6909-0.92604 5.5668-1.2515 1.8732-0.33602 3.7624-0.55827 5.6409-0.80433l5.6436-0.73554c3.7624-0.48684 7.538-0.87578 11.202-1.8045 1.8388-0.43921 3.6592-0.96573 5.4557-1.5663 0.89959-0.29633 1.7939-0.60854 2.6802-0.94191 0.88636-0.33602 1.7674-0.68527 2.6458-1.0451-1.7066 0.8308-3.4634 1.561-5.2414 2.2304-1.7859 0.65088-3.601 1.225-5.4398 1.7145-0.92075 0.24606-1.8442 0.47096-2.7808 0.65881-0.93663 0.18786-1.8759 0.34396-2.8152 0.48684-1.8785 0.28575-3.7597 0.5371-5.6409 0.78581l-5.6515 0.68792c-1.8838 0.22225-3.765 0.45772-5.6356 0.7276-1.8706 0.27517-3.728 0.64029-5.5642 1.1007-1.8415 0.4445-3.6618 0.9816-5.4663 1.5663zm-1.0663-12.306c0.62177 0.18521 1.2435 0.37306 1.86 0.56621 0.61912 0.1905 1.233 0.39158 1.86 0.55033 0.62442 0.17198 1.2435 0.3519 1.8732 0.50006 0.62706 0.15611 1.2515 0.3228 1.8838 0.45509 2.5188 0.5715 5.0615 1.0292 7.6226 1.3494 2.5612 0.32809 5.1356 0.52917 7.7179 0.61119 2.5823 0.0794 5.17 0.0582 7.7629-0.0503-2.5744 0.31221-5.17 0.47096-7.7682 0.46302-2.5982 3e-3 -5.1991-0.17727-7.7788-0.50006-2.5797-0.33338-5.1408-0.81492-7.6544-1.4737-0.62971-0.15611-1.2541-0.33602-1.8785-0.52123-0.62442-0.17727-1.2409-0.38365-1.8574-0.58473-0.61912-0.19579-1.2224-0.43656-1.8309-0.6641-0.60589-0.22755-1.2118-0.46303-1.8124-0.70115z"/><path d="m54.356 1.8383c-6.0877 5.9635-28.882 6.1419-34.769 0m18.224 114.83c9.6255 0.0635 19.719-0.50536 30.207-1.9182 1.1271-0.15081 2.2463-0.31221 3.3576-0.4789v-74.798c-0.50007-0.20903-1.1668-0.51859-1.9182-0.9578-2.9051-1.7066-4.482-3.8761-4.7942-4.3154-1.4896-2.1008-1.9844-4.0587-2.3971-5.7547-0.635-2.6167-0.59266-4.8154-0.47889-9.1096 0.0185-0.68527 0.0767-2.6644 0.47889-7.6729 0.26459-3.2835 0.52652-6.0034 0.71967-7.911l-8.6307-1.9182s-2.5453 13.29-2.7173 13.912c-0.09 0.32279-0.11642 0.56621-0.28046 0.83873-0.22754 0.381-0.53181 0.59002-0.6985 0.6985-6.8987 4.0814-21.715 3.6852-27.376 0-0.16668-0.11112-0.47095-0.3175-0.6985-0.6985-0.16139-0.27252-0.1905-0.51858-0.28045-0.83873-0.17198-0.62177-2.7173-13.912-2.7173-13.912l-8.6307 1.9182c0.19314 1.9076 0.45508 4.6276 0.71966 7.911 0.40217 5.0059 0.46038 6.985 0.4789 7.6729 0.11377 4.2942 0.1561 6.4929-0.4789 9.1096-0.41275 1.696-0.90752 3.6512-2.3971 5.7547-0.31221 0.43921-1.8891 2.6088-4.7942 4.3154-0.75142 0.44186-1.4182 0.74877-1.9182 0.9578v74.798c1.1112 0.16669 2.2304 0.32809 3.3576 0.4789 10.485 1.4129 20.582 1.9817 30.207 1.9182z"/></svg>`,
  sven: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 153.934 137.872" stroke-width="1.6" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path opacity="0.22" fill="currentColor" d="m17.318 121.895-1.857 12.248s3.126 3.352 11.096 6.107 13.488 1.902 13.488 1.902l1.88-9.748-1.335-.572c-2.272-.593-5.66-2.2-8.264-2.887-5.058-1.935-11.312-2.899-15.008-7.05zm74.046-92.867c-4.717.14-9.125-1.778-13.084-4.694-2.75-2.025-5.882-8.39-5.882-8.39l-5.783 2.47s1.96 4.905 3.64 6.882c2.542 2.986 5.778 5.551 9.382 7.096 3.647 1.563 7.461 1.781 11.746 1.922m-.021-5.286c4.716.14 9.125-1.778 13.084-4.694 2.75-2.025 5.882-8.39 5.882-8.39l5.782 2.47s-1.959 4.905-3.64 6.882c-2.54 2.986-5.778 5.551-9.382 7.096-3.646 1.563-7.46 1.781-11.746 1.922m38.506 100.651c-1.979 1.396-4.45 2.158-6.75 2.748-6.364.818-12.714 1.773-19.094 2.475-3.529 1.416-7.711-2.16-11.092.908-3.039 2.217-6.779 2.32-10.27 1.277-3.76-.32-7.064-2.24-10.812-2.557-3.034-.483-5.68-.84-8.732-1.728-1.157-.65-2.44-1.295-3.727-1.947l-.193.004.203 12.804s10.945 4.765 36.594 3.51c25.648-1.254 34.205-5.797 34.205-5.797l-.3-11.697z" transform="translate(-14.973 -15.298)"/><path opacity="0.22" fill="currentColor" d="m166.244 125.393-.04.013a6 6 0 0 1-.391.436c-1.1 1.971-3.527 2.754-5.67 3.906-4.558 1.425-9.073 2.916-13.852 3.43a4.9 4.9 0 0 1-2.275-.399h-.002l-.344.116s1.624 7.437 2.445 10.093c1.984.365 4.014.449 6.026.332 5.796-.49 11.975-1.823 16.324-5.953z" transform="translate(-14.973 -15.298)"/><path opacity="0.3" stroke-width="1.2" d="M55.638 50.453c-.385 5.075.81 10.388 1.643 15.092.802 4.026.624 8.143 2.247 12.025.118 1.655.798 3.303 1.836 4.43m-41.842 23.532c.898 2.386 5.786 6.673 2.678 8.701m1.561-35.251c3.124 3.63 5.999 8.212 10.375 10.263m124.334-10.61c.18 4.786-4.17 6.797-7.594 9.093-2.952 2.1-5.782 4.312-8.693 6.395-4.41 2.639.754 5.708 3.725 2.634 4.29-2.799 8.83-5.793 13.661-7.33 1.374 4.205-4.82 7.063-7.194 10.291-.412.78-1.564.978-2.098 1.699m-8.693-14.488c-1.695 3.28-5.244 5.035-6.795 7.294-1.015 1.426-2.777 3.012-2.498 4.896m8.393-44.864c-.793 3.762-2.034 7.6-3.197 11.391-1.178 3.272-2.772 6.508-3.797 9.692-1.685 2.4-2.096 5.208-1.898 8.093" transform="translate(-14.973 -15.298)"/><path d="M91.439 29.035c-4.717.14-9.2-1.785-13.16-4.7-2.75-2.026-5.881-8.391-5.881-8.391l-5.783 2.47s1.96 4.905 3.64 6.882c2.542 2.986 5.776 5.557 9.382 7.096 3.658 1.56 7.495 1.747 11.78 1.888m-.13-5.245c4.716.14 9.2-1.785 13.159-4.7 2.75-2.026 5.882-8.391 5.882-8.391l5.782 2.47s-1.959 4.905-3.64 6.882c-2.54 2.986-5.775 5.557-9.382 7.096-3.657 1.56-7.495 1.747-11.78 1.888M66.773 18.998 38.651 33.22c2.043 2.905 3.577 7.527 5.373 11.287 2.993 6.267 6.163 12.453 9.006 18.79 1.141 2.545 2.448 5.04 3.23 7.718.724 2.48 3.064 4.975 1.323 7.638-.024 2.569-2.833 4.213-2.679 8.508.228 2.995-.41 5.958-1.696 8.633-2.525 1.43-1.546 4.58-1.696 7.043.07 2.687-.748 5.297-1.875 7.687-2.862 2.482.845 6.5-.982 9.463-1.364 2.465-2.92 5.133-1.875 8.124.883 3.249-2.644 3.686-4.496 3.938s-6.577-2.21-9.957-3.103c-5.22-1.997-11.714-2.96-15.355-7.46-4.733-5.62 3.745-8.503 2.982-13.978-2.028-7.716 4.334-27.2 4.334-27.2s-1.064-3.19-.925-4.82c.587-6.918 5.415-13.24 7.321-19.497 2.274-7.656 5.552-14.946 8.073-22.511" transform="translate(-14.973 -15.298)"/><path d="m17.324 121.862-1.864 12.28s3.127 3.354 11.097 6.109 13.488 1.9 13.488 1.9l1.88-9.747" transform="translate(-14.973 -15.298)"/><path d="m166.52 125.633 1.944 11.734s-2.779 3.338-10.321 5.069c-7.543 1.731-12.138.52-12.138.52l-1.961-9.42" transform="translate(-14.973 -15.298)"/><path d="m115.542 19.033 21.385 8.285c2.196 2.07 4.209 4.218 5.933 6.382 1.902 3.11 2.557 6.736 4.367 9.74 1.013 3.406 1.935 6.479 3.664 9.619 1.114 3.48.44 6.806 1.822 9.75a116 116 0 0 0 4.478 9.069c1.576 3.27 1.496 7.049 1.566 10.678-1.051 4.473 5.755 6.385 3.696 10.93-1.73 3.205.587 7.03 1.053 10.465.89 4.485-2.178 8.909-.327 13.161 2.616 2.173 5.735 5.599 2.633 8.73-1.1 1.972-3.526 2.754-5.669 3.906-4.558 1.425-9.072 2.917-13.852 3.43-3.4.252-6.707-3.417-5.222-6.776.484-2.69 2.435-6.096-.336-8.509-1.053-2.397-3.417-4.164-4.288-6.856-1.886-2.776 2.589-8.14-1.766-8.568-3.686-1.857-1.738-6.23-1.111-9.319.682-3.825-1.07-7.023-2.237-10.469-1.824-2.833-3.875-5.651-3.716-9.251-.165-1.308-.276-2.536.165-3.8" transform="translate(-14.973 -15.298)"/><path d="m129.882 134.965.299 11.697s-8.557 4.543-34.206 5.797c-25.649 1.255-36.594-3.509-36.594-3.509l-.204-12.806 M140.438 31.097 127.286 70.22 M126.914 70.003c-.002 3.302-1.463 6.805.397 9.892 1.043 3.748.254 7.71-.402 11.45-1.554 3.73.192 7.36 1.207 10.93.333 3.7.172 7.518 2.262 10.825 1.655 2.881 2.399 6.458.58 9.482-.73 3.654 2.986 7.288.65 10.795-2.102 2.472-5.459 3.553-8.51 4.335-6.365.818-12.714 1.773-19.094 2.475-3.529 1.416-7.71-2.158-11.091.91-3.04 2.217-6.78 2.32-10.271 1.277-3.76-.32-7.065-2.24-10.813-2.557-3.034-.483-5.678-.841-8.73-1.729-2.47-1.386-5.51-2.798-7.956-4.157-1.978-2.515-.955-6.19.185-9.108.426-3.386 1.54-6.768 2.22-10.182.114-4.08.677-8.15.181-12.217-.096-3.456.332-6.947-.545-10.33-.473-4.195.756-8.414.545-12.636l-.181-.182" transform="translate(-14.973 -15.298)"/></svg>`,
};

export function partialDraftNotice(design) {
  return design.omittedPieces
    ? `Partial drape draft. Omitted pieces: ${design.omittedPieces.join(", ")}.`
    : "";
}

// FreeSewing consumes millimetres. `hips` in FreeSewing is high-hip (iliac crest),
// distinct from full buttocks (`body.hip_cm`). Shoulder width includes surface beyond joints.
export function makeFreeSewingMeasurements(body) {
  if (!body?.landmarks_m) throw new Error("Measure the mannequin before drafting a FreeSewing pattern.");
  const l = body.landmarks_m;
  const hpsToWaist = (l.shoulder_y - l.waist_y) * 1000;
  const hpsToBust = Number.isFinite(l.bust_y) ? (l.shoulder_y - l.bust_y) * 1000 : hpsToWaist * 0.62;
  const shoulderWidth = 2 * l.shoulder_x * 1000 + body.upper_arm_cm * 10 / (2 * Math.PI);
  const upperHipCm = body.waist_cm * 0.25 + body.hip_cm * 0.75;
  return {
    biceps: body.upper_arm_cm * 10,
    chest: body.bust_cm * 10,
    hips: upperHipCm * 10,
    waist: body.waist_cm * 10,
    hpsToBust,
    hpsToWaistBack: hpsToWaist,
    hpsToWaistFront: hpsToWaist + 10,
    neck: body.neck_cm * 10,
    shoulderSlope: 13,
    shoulderToShoulder: shoulderWidth,
    waistToHips: (l.waist_y - l.hip_y) * 1000,
    waistToArmpit: (l.underarm_y - l.waist_y) * 1000,
    waistToFloor: (l.waist_y - l.floor_y) * 1000,
    shoulderToWrist: body.arm_cm * 10,
    wrist: body.wrist_cm * 10,
  };
}

// --- Cubic Bezier helpers ---

function lerp2(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function splitCubic(p0, cp1, cp2, p3, t = 0.5) {
  const p01 = lerp2(p0, cp1, t);
  const p12 = lerp2(cp1, cp2, t);
  const p23 = lerp2(cp2, p3, t);
  const p012 = lerp2(p01, p12, t);
  const p123 = lerp2(p12, p23, t);
  const mid = lerp2(p012, p123, t);
  return [
    { from: p0, cp1: p01, cp2: p012, to: mid },
    { from: mid, cp1: p123, cp2: p23, to: p3 },
  ];
}

function pt(o) {
  return [o.x, o.y];
}

function mirrorX(p) {
  return [-p[0], p[1]];
}

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function extractSegments(ops) {
  const segs = [];
  let cur = null;
  for (const op of ops) {
    if (op.type === "move") {
      cur = pt(op.to);
    } else if (op.type === "line" && cur) {
      const to = pt(op.to);
      if (dist(cur, to) > 0.25) {
        segs.push({ type: "line", from: cur, to });
      }
      cur = to;
    } else if (op.type === "curve" && cur) {
      const to = pt(op.to);
      if (dist(cur, to) > 0.25) {
        segs.push({ type: "curve", from: cur, cp1: pt(op.cp1), cp2: pt(op.cp2), to });
      }
      cur = to;
    }
  }
  return segs;
}

// Ensure polygon points are in clockwise order in +X right / +Y down screen-pattern space
// (positive signed area in standard screen coordinates where y increases downward).
function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a * 0.5;
}

// Build a normalized FashionCraft PolygonPattern + Pattern bounds from ordered closed segments
// in millimetres. Each segment has { name, from, to, cp1?, cp2? }.
function buildPolygonFromSegments(rawSegs, targetEdgeM = 0.028) {
  // Collect all coordinates (vertices + curve controls) to shift origin to [0, 0].
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of rawSegs) {
    for (const p of [s.from, s.to, s.cp1, s.cp2].filter(Boolean)) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  const toM = (p) => [(p[0] - minX) * MM_TO_M, (p[1] - minY) * MM_TO_M];
  let segs = rawSegs.map((s) => ({
    name: s.name,
    from: toM(s.from),
    to: toM(s.to),
    cp1: s.cp1 ? toM(s.cp1) : null,
    cp2: s.cp2 ? toM(s.cp2) : null,
  }));

  // FashionCraft panels wind clockwise in (u, v) with +v down (signedArea > 0).
  const verts = segs.map((s) => s.from);
  const reversed = signedArea(verts) < 0;
  if (reversed) {
    segs = segs
      .slice()
      .reverse()
      .map((s) => ({
        name: s.name,
        from: s.to,
        to: s.from,
        cp1: s.cp2,
        cp2: s.cp1,
      }));
  }

  const points = segs.map((s) => s.from);
  const edges = segs.map((s) => s.name);
  const curves = {};
  for (const s of segs) {
    if (s.cp1 && s.cp2) {
      curves[s.name] = [s.cp1, s.cp2];
    }
  }
  const width = (maxX - minX) * MM_TO_M;
  const height = (maxY - minY) * MM_TO_M;
  return {
    pattern: { width, height, nx: 1, ny: 1 },
    polygon: {
      points,
      edges,
      subdivisions: 2,
      meshing: {
        target_edge_m: targetEdgeM,
        anisotropy: 1.0,
        axis_degrees: 0.0,
        min_angle_degrees: 25.0,
        max_vertices: 12000,
      },
      curves,
    },
    originMm: [minX, minY],
    reversed,
  };
}

// Unfold a half-bodice cut on fold along x = 0 (right half runs in x >= 0).
// Input `rightSegs` must run continuously from center-top (x=0, neck) -> shoulder -> armhole -> side -> hem -> center-bottom (x=0, hem).
function unfoldSymmetricBodice(rightSegs, targetEdgeM) {
  const full = [];
  for (const s of rightSegs) {
    full.push({
      name: `${s.name}-right`,
      from: s.from,
      to: s.to,
      cp1: s.cp1 || null,
      cp2: s.cp2 || null,
    });
  }
  // Mirror in reverse order so the loop continues from center-bottom -> left hem -> left side -> left armhole -> left shoulder -> left neck -> center-top.
  for (let i = rightSegs.length - 1; i >= 0; i--) {
    const s = rightSegs[i];
    full.push({
      name: `${s.name}-left`,
      from: mirrorX(s.to),
      to: mirrorX(s.from),
      cp1: s.cp2 ? mirrorX(s.cp2) : null,
      cp2: s.cp1 ? mirrorX(s.cp1) : null,
    });
  }
  return buildPolygonFromSegments(full, targetEdgeM);
}

function reverseSeg(s, name) {
  return {
    name,
    from: s.to,
    to: s.from,
    cp1: s.cp2 || null,
    cp2: s.cp1 || null,
  };
}

// Avoid degenerate corner hooks on shallow back necklines (such as Sven) where a
// zero-length centre-back handle pushes cp2 within a few millimetres of the shoulder
// corner, causing curve flattening to pack ~1.5 mm sliver triangles next to the high-
// stiffness shoulder seam. Keeps endpoints and horizontal centre-back tangent intact.
function regularizeNeckCurve(seg) {
  if (!seg.cp1 || !seg.cp2) return seg;
  const startHandle = dist(seg.from, seg.cp1);
  const dxCorner = seg.to[0] - seg.cp2[0];
  const dyDrop = seg.from[1] - seg.to[1];
  const spanX = seg.to[0] - seg.from[0];
  if (startHandle < 1.0 && spanX > 30 && dyDrop > 0 && dyDrop < 32 && dxCorner >= 0 && dxCorner < 22) {
    const backedX = Math.max(seg.from[0] + spanX * 0.45, seg.to[0] - 24);
    return { ...seg, cp2: [backedX, seg.cp2[1]] };
  }
  return seg;
}

function buildBodiceRightHalf(segs) {
  // The FreeSewing half runs from the centre hem to the centre neck. The curves
  // between side and shoulder are the entire armscye, from underarm to shoulder.
  const [hem, side, ...outline] = segs.filter((s) => Math.abs(s.from[0]) > 0.5 || Math.abs(s.to[0]) > 0.5);
  const neck = outline.pop();
  const shoulder = outline.pop();
  return [
    regularizeNeckCurve(reverseSeg(neck, "neck")),
    reverseSeg(shoulder, "shoulder"),
    ...outline.reverse().map((s, i) => reverseSeg(s, `arm-${i + 1}`)),
    reverseSeg(side, "side"),
    reverseSeg(hem, "hem"),
  ];
}

function segmentLength(s) {
  if (!s.cp1) return dist(s.from, s.to);
  // Use the control polygon to bound the error, including nearly straight curves.
  const chord = dist(s.from, s.to);
  const control = dist(s.from, s.cp1) + dist(s.cp1, s.cp2) + dist(s.cp2, s.to);
  if (control - chord < 0.005) return (control + chord) / 2;
  return splitCubic(s.from, s.cp1, s.cp2, s.to).reduce((length, half) => length + segmentLength(half), 0);
}

function sleeveOutline(segs, kind, frontShare) {
  // Both paths start with different straight edges. The cap itself always runs
  // from the front biceps endpoint through the shoulder to the back biceps endpoint.
  const cap = segs.slice();
  const cuff = kind === "teagan" ? cap.shift() : cap.pop();
  const underFront = cap.shift();
  const underBack = cap.pop();
  const lengths = cap.map(segmentLength);
  let remaining = lengths.reduce((a, b) => a + b, 0) * frontShare;
  const front = [];
  while (remaining - lengths[0] >= 0) {
    remaining -= lengths.shift();
    front.push(cap.shift());
  }
  const segment = cap.shift();
  const split = (t) => splitCubic(segment.from, segment.cp1, segment.cp2, segment.to, t);
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (segmentLength(split(mid)[0]) < remaining) lo = mid;
    else hi = mid;
  }
  let shoulder = segment.from;
  // Avoid tiny edges when the balanced shoulder coincides with a FreeSewing cubic joint.
  if (remaining < 0.25) cap.unshift(segment);
  else if (lengths[0] - remaining < 0.25) {
    front.push(segment);
    shoulder = segment.to;
  } else {
    const [a, b] = split((lo + hi) / 2);
    front.push(a);
    cap.unshift(b);
    shoulder = a.to;
  }
  return {
    shoulder,
    front: front.map((s, i) => ({ ...s, name: `cap-front-${i + 1}` })),
    back: cap.map((s, i) => ({ ...s, name: `cap-back-${i + 1}` })),
    underFront: { ...underFront, name: "underarm-front" },
    underBack: { ...underBack, name: "underarm-back" },
    cuff: { ...cuff, name: "cuff" },
  };
}

function buildSleeve(outline, mirrored, targetEdgeM) {
  const { underFront, front, back, underBack, cuff } = outline;
  let edges = [underFront, ...front, ...back, underBack, cuff];
  if (mirrored) {
    edges = edges.slice().reverse().map((s) => ({
      name: s.name,
      from: mirrorX(s.to),
      to: mirrorX(s.from),
      cp1: s.cp2 ? mirrorX(s.cp2) : null,
      cp2: s.cp1 ? mirrorX(s.cp1) : null,
    }));
  }
  return buildPolygonFromSegments(edges, targetEdgeM);
}

function boundary(panel, edge, reversed = false) {
  return { panel, side: "top", edge, range: [0, 1], reversed };
}

function makeSeam(id, a, b, { reverseB = false, stiffness = 120000, allowEase = false } = {}) {
  return {
    id,
    a: a[0], a_tail: a.slice(1),
    b: b[0], b_tail: b.slice(1),
    reverse_b: reverseB,
    notches: [],
    stiffness,
    allow_ease: allowEase,
  };
}

function bodicePlacement(built, landmarks, front) {
  const axisX = -built.originMm[0] * MM_TO_M;
  const midZ = (landmarks.torso_front_z + landmarks.torso_back_z) / 2;
  const side = front ? 1 : -1;
  const halfWidth = landmarks.shoulder_x + 0.055;
  const halfPiece = built.pattern.width / 2 + 0.003;
  let depth = (landmarks.torso_front_z - landmarks.torso_back_z) / 2 + 0.025;
  // Ramanujan's ellipse perimeter, divided into quarters. Leave a gap at both sides.
  const quarter = (a, b) => {
    const h = ((a - b) / (a + b)) ** 2;
    return Math.PI * (a + b) / 4 * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h)));
  };
  while (quarter(halfWidth, depth) < halfPiece) depth += 0.004;
  // Keep front and back nearly vertical with minimal 3 deg arm-root clearance and
  // a small shoulder lift so gravity drapes the hem straight down across all body sizes.
  const offset = front ? 0.036 : 0.05;
  return {
    placement: {
      translation: [-axisX, landmarks.shoulder_y + 0.012 - built.originMm[1] * MM_TO_M, midZ + side * (depth + offset)],
      rotation_degrees: [-3 * side, 0, 0],
    },
    wrap: { axis_x_m: axisX, radius_m: side * depth, half_width_m: halfWidth, max_angle_degrees: 90 },
  };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function sleevePlacement(built, outline, body, mirrored) {
  const l = body.landmarks_m;
  const arm = mirrored ? l.negative_x_arm : l.positive_x_arm;
  const [dx, dy, dz] = arm.axis;
  const acrossLength = Math.hypot(dx, dy);
  const sign = mirrored ? -1 : 1;
  // Local +u faces the front on the +x arm and the back on the mirrored arm.
  const x = [-dx * dz * sign / acrossLength, -dy * dz * sign / acrossLength, acrossLength * sign];
  const y = [-dx, -dy, -dz];
  const z = cross(x, y);
  const degrees = 180 / Math.PI;
  // Placement uses Rx * Ry * Rz. The columns here are its local axes in world space.
  const rotation = [Math.atan2(-z[1], z[2]), Math.asin(z[0]), Math.atan2(-y[0], x[0])].map((a) => a * degrees);

  const cuffV = (outline.cuff.from[1] - built.originMm[1]) * MM_TO_M;
  const bicepsV = (outline.underFront.to[1] - built.originMm[1]) * MM_TO_M;
  const bicepsWidth = dist(outline.underFront.to, outline.underBack.from) * MM_TO_M;
  const cuffWidth = dist(outline.cuff.from, outline.cuff.to) * MM_TO_M;
  const arc = 4.45; // Radians. The sleeve edges start below the sides of the arm.
  const bicepsRadius = Math.max(bicepsWidth / arc, body.upper_arm_cm * 0.01 / (2 * Math.PI) + 0.005);
  const cuffRadius = Math.max(cuffWidth / arc, body.wrist_cm * 0.01 / (2 * Math.PI) + 0.003);
  const taper = Math.max(0, bicepsRadius - cuffRadius) / (cuffV - bicepsV);
  const radius = bicepsRadius + taper * bicepsV;
  const axisX = -built.originMm[0] * MM_TO_M;
  const shoulderV = (outline.shoulder[1] - built.originMm[1]) * MM_TO_M;
  // Start the sleeve cap just out from the shoulder joint and above the arm axis.
  const axisOffset = 0.024 - shoulderV;
  const lift = 0.02;
  return {
    placement: {
      translation: arm.shoulder.map((v, i) => v + arm.axis[i] * axisOffset - x[i] * axisX - z[i] * (radius + lift)),
      rotation_degrees: rotation,
    },
    wrap: {
      axis_x_m: axisX, radius_m: -radius, max_angle_degrees: 178, taper_per_m: taper / radius,
    },
  };
}

function renderArchitecturalPatternSvg(template, designMeta, colorRgb) {
  const [r, g, b] = colorRgb || [30, 56, 98];
  const panels = template.panels;
  const cols = panels.length <= 2 ? 1 : 2;
  const rows = Math.ceil(panels.length / cols);
  const cellW = 340;
  const cellH = 380;
  const pad = 28;
  const totalW = cols * cellW + pad * 2;
  const totalH = rows * cellH + pad * 2;

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const piecesSvg = panels
    .map((panel, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const ox = pad + col * cellW;
      const oy = pad + row * cellH;
      const w = panel.pattern.width;
      const h = panel.pattern.height;
      const innerW = cellW - 56;
      const innerH = cellH - 86;
      const scale = Math.min(innerW / Math.max(w, 1e-4), innerH / Math.max(h, 1e-4));
      const drawW = w * scale;
      const drawH = h * scale;
      const tx = ox + (cellW - drawW) * 0.5;
      const ty = oy + 42 + (innerH - drawH) * 0.5;

      const pts = panel.polygon.points;
      const edges = panel.polygon.edges;
      const curves = panel.polygon.curves || {};

      const px = (p) => (tx + p[0] * scale).toFixed(2);
      const py = (p) => (ty + p[1] * scale).toFixed(2);

      let d = `M ${px(pts[0])} ${py(pts[0])}`;
      for (let i = 0; i < pts.length; i++) {
        const next = pts[(i + 1) % pts.length];
        const edgeName = edges[i];
        const c = curves[edgeName];
        if (c && c.length === 2) {
          d += ` C ${px(c[0])} ${py(c[0])}, ${px(c[1])} ${py(c[1])}, ${px(next)} ${py(next)}`;
        } else {
          d += ` L ${px(next)} ${py(next)}`;
        }
      }
      d += " Z";

      // Vertical grainline centered in the panel
      const gx = (tx + drawW * 0.5).toFixed(2);
      const gy1 = (ty + drawH * 0.22).toFixed(2);
      const gy2 = (ty + drawH * 0.78).toFixed(2);

      // Corner & key notch dots
      const dots = pts
        .map((p) => `<circle cx="${px(p)}" cy="${py(p)}" r="2.2" fill="#c93b2b" />`)
        .join("");

      const dimText = `${(w * 100).toFixed(1)} × ${(h * 100).toFixed(1)} cm`;
      const label = panel.name
        .split(" ")
        .map((w0) => w0.charAt(0).toUpperCase() + w0.slice(1))
        .join(" ");

      return `
        <g>
          <text x="${(ox + 16).toFixed(1)}" y="${(oy + 22).toFixed(1)}" font-size="13" font-weight="600" fill="#161614">${esc(label)}</text>
          <text x="${(ox + cellW - 16).toFixed(1)}" y="${(oy + 22).toFixed(1)}" font-size="12" text-anchor="end" fill="#5a5953">${esc(dimText)}</text>
          <path d="${d}" fill="rgba(${r},${g},${b},0.10)" stroke="#161614" stroke-width="1.65" stroke-linejoin="round" />
          <line x1="${gx}" y1="${gy1}" x2="${gx}" y2="${gy2}" stroke="#c93b2b" stroke-width="1" stroke-dasharray="4 3" />
          <path d="M ${gx} ${gy1} l -3.5 6 M ${gx} ${gy1} l 3.5 6 M ${gx} ${gy2} l -3.5 -6 M ${gx} ${gy2} l 3.5 -6" stroke="#c93b2b" stroke-width="1" fill="none" />
          ${dots}
        </g>
      `;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" style="font-family:'Instrument Sans',-apple-system,sans-serif">
    <title>${esc(designMeta.label)} — FreeSewing.js Pattern</title>
    <desc>${esc(partialDraftNotice(designMeta) || designMeta.description)}</desc>
    ${piecesSvg}
  </svg>`;
}

/**
 * Drafts a FreeSewing design in JS and returns:
 * - `template`: FashionCraft GarmentTemplate v2 object ready for `DrapeSession.fromTemplate`
 * - `freesewingSvg`: crisp styled 2D architectural technical pattern SVG
 * - `measurements`: the millimetre body measurements fed to FreeSewing
 * - `design`: metadata for UI display
 */
export function draftFreeSewingToFashionCraft({
  designId = "teagan",
  bodyCm,
  options = {},
  fabricId = null,
  colorRgb = null,
}) {
  const meta = FREESEWING_DESIGNS.find((d) => d.id === designId) || FREESEWING_DESIGNS[0];
  const Design = { teagan: Teagan, aaron: Aaron, sven: Sven }[meta.id];
  const measurements = makeFreeSewingMeasurements(bodyCm);

  const mergedOptions = { ...(meta.fixedOptions || {}) };
  for (const o of meta.options) {
    mergedOptions[o.key] = options[o.key] ?? o.default;
  }
  if (meta.id === "teagan" && mergedOptions.hipsEase === undefined) {
    mergedOptions.hipsEase = Math.max(0.08, mergedOptions.chestEase);
  }

  // Draft clean seamline geometry (sa: 0, complete: false) for exact 3D meshing and 2D rendering.
  const cleanPattern = new Design({
    measurements,
    options: mergedOptions,
    sa: 0,
    complete: false,
    paperless: false,
  });
  cleanPattern.draft();
  const parts = cleanPattern.parts[0];

  const chosenFabric = FABRIC_LIBRARY[fabricId || meta.defaultFabric] || FABRIC_LIBRARY.jersey;
  const chosenColor = colorRgb || meta.defaultColor;

  const targetEdgeM = meta.id === "aaron" ? 0.022 : 0.025;
  const notice = partialDraftNotice(meta);
  const panels = [];
  const panelWraps = {};
  const seams = [];

  const addPanel = (id, label, built, arrangement) => {
    panels.push({
      id,
      name: label,
      pattern: built.pattern,
      polygon: built.polygon,
      fabric: chosenFabric.id,
      grain_degrees: 90,
      placement: arrangement.placement,
      ...(notice ? { cutting: { notes: [notice] } } : {}),
    });
    panelWraps[id] = arrangement.wrap;
  };

  const bodice = {};
  for (const side of ["front", "back"]) {
    const half = buildBodiceRightHalf(extractSegments(parts[`${meta.id}.${side}`].paths.seam.ops));
    const built = unfoldSymmetricBodice(half, targetEdgeM);
    bodice[side] = { built, arm: half.slice(2, -2) };
    addPanel(`bodice-${side}`, `${meta.id} ${side}`, built, bodicePlacement(built, bodyCm.landmarks_m, side === "front"));
  }
  for (const side of ["right", "left"]) {
    for (const edge of ["shoulder", "side"]) {
      const id = `${edge}-${side}`;
      seams.push(makeSeam(id, [boundary("bodice-front", id)], [boundary("bodice-back", id)], {
        reverseB: bodice.front.built.reversed !== bodice.back.built.reversed,
        stiffness: edge === "shoulder" ? 180000 : 100000,
      }));
    }
  }

  if (meta.id !== "aaron") {
    const armLength = (side) => bodice[side].arm.reduce((sum, s) => sum + segmentLength(s), 0);
    const frontShare = armLength("front") / (armLength("front") + armLength("back"));
    const outline = sleeveOutline(extractSegments(parts[`${meta.id}.sleeve`].paths.seam.ops), meta.id, frontShare);
    for (const side of ["right", "left"]) {
      const mirrored = side === "left";
      const sleeveId = `sleeve-${side}`;
      const sleeve = buildSleeve(outline, mirrored, targetEdgeM);
      addPanel(sleeveId, `${meta.id} sleeve ${side}`, sleeve, sleevePlacement(sleeve, outline, bodyCm, mirrored));

      // Both chains run shoulder to underarm. Pattern compilation subdivides the
      // combined chains at both sides' rest arclength breakpoints, distributing ease.
      for (const face of ["front", "back"]) {
        const a = bodice[face].arm.map((s) =>
          boundary(`bodice-${face}`, `${s.name}-${side}`, mirrored !== bodice[face].built.reversed));
        const front = face === "front";
        const cap = front ? outline.front.slice().reverse() : outline.back;
        const b = cap.map((s) => boundary(sleeveId, s.name, front !== (mirrored !== sleeve.reversed)));
        seams.push(makeSeam(`${sleeveId}-${face}`, a, b, { allowEase: true }));
      }
      seams.push(makeSeam(`${sleeveId}-underarm`,
        [boundary(sleeveId, "underarm-front")],
        [boundary(sleeveId, "underarm-back")],
        { reverseB: true }));
    }
  }

  const template = {
    format: "clothcraft-template",
    version: 2,
    name: `FreeSewing ${meta.label}${notice ? ` — ${notice}` : ""}`,
    fabrics: [
      {
        id: chosenFabric.id,
        name: chosenFabric.name,
        properties: chosenFabric.properties,
      },
    ],
    fabric_appearance: {
      [chosenFabric.id]: {
        color_srgb: chosenColor,
        roughness: chosenFabric.roughness,
      },
    },
    panels,
    seams,
    panel_wraps: panelWraps,
  };

  const freesewingSvg = renderArchitecturalPatternSvg(template, meta, chosenColor);

  return {
    template,
    freesewingSvg,
    measurements,
    design: meta,
  };
}
