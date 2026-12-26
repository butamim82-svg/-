// Shared labels and values for farm requests, administration, and the API.
export const supportRequestTypes={
 question:'استفسار',
 suggestion:'اقتراح تحسين',
 technical:'مشكلة فنية',
 opening_data:'رفع البيانات الافتتاحية',
};
export const supportRequestTypeHints={
 question:'ما الذي تريد الاستفسار عنه؟',
 suggestion:'ما التحسين الذي تقترحه؟ وكيف سيساعدك؟',
 technical:'اشرح المشكلة والخطوات التي ظهرت فيها',
 opening_data:'وضح البيانات التي تحتاج مساعدة في رفعها',
};
export const validSupportRequestType=value=>Object.hasOwn(supportRequestTypes,value);
