"""Shared taxonomy in the gateway schema examples."""

from .common import (
    DEFAULT_DEPARTMENT_MIN_CONFIDENCE,
    DEFAULT_MAX_RECOMMENDED_DEPARTMENTS,
)

CAMPUS_TAXONOMY_EXAMPLE = {
    "categories": [
        {
            "code": "ELECTRICAL",
            "name": "ไฟฟ้าและแสงสว่าง",
            "description": "ระบบไฟฟ้า ตู้ควบคุม ไฟส่องสว่าง ปลั๊ก และสายไฟ",
        },
        {
            "code": "BUILDING",
            "name": "อาคารและสถานที่",
            "description": "โครงสร้างอาคาร ประตู หน้าต่าง ลิฟต์ และเฟอร์นิเจอร์ส่วนกลาง",
        },
        {
            "code": "WATER",
            "name": "น้ำและท่อระบายน้ำ",
            "description": "ระบบประปา น้ำรั่ว ท่ออุดตัน และน้ำท่วมขัง",
        },
        {
            "code": "INTERNET",
            "name": "อินเทอร์เน็ตและอุปกรณ์",
            "description": "เครือข่าย Wi-Fi KUWIN สาย LAN และอุปกรณ์ไอทีส่วนกลาง",
        },
        {
            "code": "SAFETY",
            "name": "ความปลอดภัยและการจราจร",
            "description": "จุดเสี่ยงอันตราย อัคคีภัย สิ่งกีดขวาง และการจราจร",
        },
    ],
    "departments": [
        {
            "code": "BUILDINGS_UTILITIES",
            "name": "กองอาคารสถานที่และสาธารณูปโภค",
            "responsibility_scope": "ซ่อมบำรุงระบบไฟฟ้า ตู้ควบคุมไฟ แสงสว่าง ประปา ท่อระบายน้ำ และโครงสร้างอาคารส่วนกลาง",
            "supported_categories": ["ELECTRICAL", "BUILDING", "WATER"],
            "location_scope": "อาคารและพื้นที่ส่วนกลาง มก. บางเขน",
        },
        {
            "code": "SAFETY_SECURITY",
            "name": "งานรักษาความปลอดภัยและจราจร",
            "responsibility_scope": "กั้นพื้นที่อันตราย ระงับเหตุฉุกเฉินเบื้องต้น อัคคีภัย และความปลอดภัยการสัญจรภายในวิทยาเขต",
            "supported_categories": ["SAFETY", "ELECTRICAL"],
            "location_scope": "ทุกพื้นที่ภายใน มก. บางเขน",
        },
        {
            "code": "OCS_NETWORK",
            "name": "สำนักบริการคอมพิวเตอร์ (เครือข่าย)",
            "responsibility_scope": "ดูแลระบบอินเทอร์เน็ต Wi-Fi KUWIN เครือข่ายสาย LAN และระบบบัญชีผู้ใช้ไอที",
            "supported_categories": ["INTERNET"],
            "location_scope": "ทุกอาคารเรียนและหอสมุด มก. บางเขน",
        },
    ],
    "department_min_confidence": DEFAULT_DEPARTMENT_MIN_CONFIDENCE,
    "max_recommended_departments": DEFAULT_MAX_RECOMMENDED_DEPARTMENTS,
    "severity_rubric": {
        "LOW": "ผลกระทบจำกัด ไม่กระทบความปลอดภัยหรือการใช้งานหลัก เช่น ความชำรุดเล็กน้อยหรือความสวยงาม",
        "MEDIUM": "กระทบความสะดวกหรือการใช้งานบางส่วน แต่ยังมีทางเลือกทดแทน เช่น ไฟบางจุดดับหรืออุปกรณ์บางชิ้นชำรุด",
        "HIGH": "กระทบการใช้งานหลักของพื้นที่ส่วนกลางหรือผู้ใช้จำนวนมาก เช่น น้ำไม่ไหล อินเทอร์เน็ตล่มทั้งอาคาร หรือลิฟต์ใช้งานไม่ได้",
        "CRITICAL": "มีความเสี่ยงอันตรายต่อความปลอดภัย ชีวิต หรือทรัพย์สินโดยตรง ต้องรับทราบเร่งด่วน เช่น ไฟฟ้าลัดวงจร/ไฟรั่ว โครงสร้างเสี่ยงถล่ม หรือน้ำท่วมขังบริเวณอุปกรณ์ไฟฟ้า",
    },
    "severity_weights": {
        "safety_risk": 0.4,
        "operational_impact": 0.25,
        "affected_scope": 0.2,
        "urgency": 0.15,
    },
    "severity_thresholds": {
        "medium": 0.8,
        "high": 1.6,
        "critical": 2.35,
    },
}
