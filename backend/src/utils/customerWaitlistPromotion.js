function customerWaitlistPromotion(promotion) {
    const { userId, lockId, ...customerVisiblePromotion } = promotion;
    return customerVisiblePromotion;
}

module.exports = customerWaitlistPromotion;
